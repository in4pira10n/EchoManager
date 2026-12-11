package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type automationAction struct {
	InstanceID string `json:"instanceId"`
	Action     string `json:"action"`
}

type automationTrigger struct {
	Type       string `json:"type"` // once, daily, interval, event
	At         string `json:"at,omitempty"`
	Every      int    `json:"every,omitempty"`
	Unit       string `json:"unit,omitempty"` // minutes, hours, days
	InstanceID string `json:"instanceId,omitempty"`
	Event      string `json:"event,omitempty"` // started, stopped, changed
}

type automation struct {
	ID        string             `json:"id"`
	Name      string             `json:"name"`
	Icon      string             `json:"icon"`
	Color     string             `json:"color"`
	Enabled   bool               `json:"enabled"`
	Trigger   automationTrigger  `json:"trigger"`
	Actions   []automationAction `json:"actions"`
	NextRun   string             `json:"nextRun,omitempty"`
	LastRun   string             `json:"lastRun,omitempty"`
	LastError string             `json:"lastError,omitempty"`
}

type automationStore struct {
	mu      sync.Mutex
	path    string
	items   []automation
	manager *instanceManager
	busy    map[string]bool
	states  map[string]string
	stop    chan struct{}
}

func newAutomationStore(dataDir string, manager *instanceManager) (*automationStore, error) {
	s := &automationStore{path: filepath.Join(dataDir, "automations.json"), items: []automation{}, manager: manager, busy: map[string]bool{}, states: map[string]string{}, stop: make(chan struct{})}
	data, err := os.ReadFile(s.path)
	if err == nil {
		if err := json.Unmarshal(data, &s.items); err != nil {
			return nil, fmt.Errorf("read automations: %w", err)
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	seen := map[string]bool{}
	for i := range s.items {
		item := &s.items[i]
		if !idPattern.MatchString(item.ID) || seen[item.ID] {
			return nil, errors.New("invalid automation IDs")
		}
		seen[item.ID] = true
		if err := validateAutomation(*item); err != nil {
			return nil, err
		}
		if item.Enabled && item.Trigger.Type == "interval" && item.NextRun == "" {
			item.NextRun = time.Now().Add(automationInterval(item.Trigger)).Format(time.RFC3339)
		}
	}
	go s.loop()
	go s.refreshRemoteLoop()
	return s, nil
}

func automationInterval(trigger automationTrigger) time.Duration {
	unit := time.Second
	switch trigger.Unit {
	case "minutes":
		unit = time.Minute
	case "hours":
		unit = time.Hour
	case "days":
		unit = 24 * time.Hour
	}
	return time.Duration(trigger.Every) * unit
}

func validateAutomation(item automation) error {
	if strings.TrimSpace(item.Name) == "" || len(item.Name) > 200 || !symbolNamePattern.MatchString(item.Icon) || !accentColorPattern.MatchString(item.Color) {
		return apiError{400, uiText("backend.automation.message001")}
	}
	switch item.Trigger.Type {
	case "once":
		if _, err := time.Parse(time.RFC3339, item.Trigger.At); err != nil {
			return apiError{400, uiText("backend.automation.message002")}
		}
	case "daily":
		if _, err := time.Parse("15:04", item.Trigger.At); err != nil {
			return apiError{400, uiText("backend.automation.message003")}
		}
	case "interval":
		if item.Trigger.Every < 1 || item.Trigger.Every > 100000 || (item.Trigger.Unit != "seconds" && item.Trigger.Unit != "minutes" && item.Trigger.Unit != "hours" && item.Trigger.Unit != "days") {
			return apiError{400, uiText("backend.automation.message004")}
		}
	case "event":
		if !idPattern.MatchString(item.Trigger.InstanceID) || (item.Trigger.Event != "started" && item.Trigger.Event != "stopped" && item.Trigger.Event != "changed") {
			return apiError{400, uiText("backend.automation.message005")}
		}
	default:
		return apiError{400, uiText("backend.automation.message006")}
	}
	if len(item.Actions) < 1 || len(item.Actions) > 50 {
		return apiError{400, uiText("backend.automation.message007")}
	}
	for _, a := range item.Actions {
		if !idPattern.MatchString(a.InstanceID) || (a.Action != "start" && a.Action != "stop" && a.Action != "toggle") {
			return apiError{400, uiText("backend.automation.message008")}
		}
	}
	return nil
}

func (s *automationStore) saveLocked(items []automation) error {
	data, err := json.MarshalIndent(items, "", "  ")
	if err != nil {
		return err
	}
	if err = os.MkdirAll(filepath.Dir(s.path), 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(s.path), ".automations-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if err = f.Chmod(0600); err != nil {
		return err
	}
	if _, err = f.Write(data); err != nil {
		return err
	}
	if err = f.Sync(); err != nil {
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	if err = replaceFile(f.Name(), s.path); err != nil {
		return err
	}
	s.items = items
	return nil
}

func (s *automationStore) handler(auth *authManager) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && !sameOriginRequest(r) {
			writeAPIError(w, apiError{403, uiText("backend.auth.message011")})
			return
		}
		if auth == nil {
			writeAPIError(w, apiError{401, uiText("backend.auth.message010")})
			return
		}
		if _, ok := auth.currentUser(r); !ok {
			writeAPIError(w, apiError{401, uiText("backend.auth.message010")})
			return
		}
		s.handle(w, r)
	})
}

func (s *automationStore) handle(w http.ResponseWriter, r *http.Request) {
	path := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/automations"), "/")
	s.mu.Lock()
	defer s.mu.Unlock()
	if path == "" && r.Method == http.MethodGet {
		writeJSON(w, 200, map[string]any{"automations": s.items})
		return
	}
	if path == "" && r.Method == http.MethodPost {
		var item automation
		if err := decodeJSON(w, r, &item); err != nil {
			writeAPIError(w, err)
			return
		}
		item.Name = strings.TrimSpace(item.Name)
		if err := validateAutomation(item); err != nil {
			writeAPIError(w, err)
			return
		}
		if item.Trigger.Type == "event" {
			if _, ok := s.manager.instanceByID(item.Trigger.InstanceID); !ok {
				writeAPIError(w, apiError{400, uiText("backend.automation.message009")})
				return
			}
		}
		for _, a := range item.Actions {
			if _, ok := s.manager.instanceByID(a.InstanceID); !ok {
				writeAPIError(w, apiError{400, uiText("backend.automation.message009")})
				return
			}
		}
		id, err := randomID()
		if err != nil {
			writeAPIError(w, err)
			return
		}
		item.ID = id
		if item.Enabled && item.Trigger.Type == "interval" {
			item.NextRun = time.Now().Add(automationInterval(item.Trigger)).Format(time.RFC3339)
		}
		items := append(append([]automation{}, s.items...), item)
		if err = s.saveLocked(items); err != nil {
			writeAPIError(w, err)
			return
		}
		writeJSON(w, 201, item)
		return
	}
	parts := strings.Split(path, "/")
	id := parts[0]
	index := -1
	for i := range s.items {
		if s.items[i].ID == id {
			index = i
			break
		}
	}
	if index < 0 {
		writeAPIError(w, apiError{404, uiText("backend.automation.message010")})
		return
	}
	if len(parts) == 1 && (r.Method == http.MethodPut || r.Method == http.MethodDelete) {
		if r.Method == http.MethodDelete {
			items := append([]automation{}, s.items[:index]...)
			items = append(items, s.items[index+1:]...)
			if err := s.saveLocked(items); err != nil {
				writeAPIError(w, err)
				return
			}
			delete(s.busy, id)
			writeJSON(w, 200, map[string]bool{"deleted": true})
			return
		}
		var item automation
		if err := decodeJSON(w, r, &item); err != nil {
			writeAPIError(w, err)
			return
		}
		item.ID = id
		item.Name = strings.TrimSpace(item.Name)
		if err := validateAutomation(item); err != nil {
			writeAPIError(w, err)
			return
		}
		if item.Trigger.Type == "event" {
			if _, ok := s.manager.instanceByID(item.Trigger.InstanceID); !ok {
				writeAPIError(w, apiError{400, uiText("backend.automation.message009")})
				return
			}
		}
		for _, a := range item.Actions {
			if _, ok := s.manager.instanceByID(a.InstanceID); !ok {
				writeAPIError(w, apiError{400, uiText("backend.automation.message009")})
				return
			}
		}
		old := s.items[index]
		item.LastRun = old.LastRun
		item.LastError = old.LastError
		item.NextRun = old.NextRun
		if old.Trigger != item.Trigger || (item.Enabled && !old.Enabled) {
			item.LastRun = ""
			item.LastError = ""
		}
		if item.Enabled && item.Trigger.Type == "interval" && (!old.Enabled || old.Trigger != item.Trigger) {
			item.NextRun = time.Now().Add(automationInterval(item.Trigger)).Format(time.RFC3339)
		}
		if !item.Enabled {
			item.NextRun = ""
		}
		items := append([]automation{}, s.items...)
		items[index] = item
		if err := s.saveLocked(items); err != nil {
			writeAPIError(w, err)
			return
		}
		writeJSON(w, 200, item)
		return
	}
	writeAPIError(w, apiError{404, uiText("backend.automation.message011")})
}

func (s *automationStore) loop() {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-s.stop:
			return
		case now := <-ticker.C:
			s.tick(now)
		}
	}
}

func (s *automationStore) refreshRemoteLoop() {
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-s.stop:
			return
		case <-ticker.C:
			s.mu.Lock()
			needsRemoteEvents := false
			for _, item := range s.items {
				if item.Enabled && item.Trigger.Type == "event" {
					if instance, ok := s.manager.instanceByID(item.Trigger.InstanceID); ok && instance.DeviceID != "" {
						needsRemoteEvents = true
						break
					}
				}
			}
			s.mu.Unlock()
			if !needsRemoteEvents {
				continue
			}
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			_ = s.manager.refreshRemoteStates(ctx, "")
			cancel()
		}
	}
}

func (s *automationStore) tick(now time.Time) {
	s.manager.mu.Lock()
	current := map[string]string{}
	for _, i := range s.manager.instances {
		current[i.ID] = i.Status
	}
	s.manager.mu.Unlock()
	s.mu.Lock()
	defer s.mu.Unlock()
	items := append([]automation{}, s.items...)
	changed := false
	for i := range items {
		a := &items[i]
		fire := false
		if a.Enabled {
			switch a.Trigger.Type {
			case "event":
				before, known := s.states[a.Trigger.InstanceID]
				after := current[a.Trigger.InstanceID]
				if known && before != after && a.Trigger.InstanceID != "" {
					fire = (a.Trigger.Event == "changed" && ((before == statusRunning || before == statusStopped) && (after == statusRunning || after == statusStopped))) || (a.Trigger.Event == "started" && after == statusRunning && before != statusRunning) || (a.Trigger.Event == "stopped" && after == statusStopped && before != statusStopped)
				}
			case "once":
				at, err := time.Parse(time.RFC3339, a.Trigger.At)
				if err == nil && !now.Before(at) && a.LastRun == "" {
					fire = true
					a.Enabled = false
					changed = true
				}
			case "daily":
				due, err := time.ParseInLocation("15:04", a.Trigger.At, now.Location())
				if err == nil && now.Hour() == due.Hour() && now.Minute() == due.Minute() && a.LastRun[:min(len(a.LastRun), 10)] != now.Format("2006-01-02") {
					fire = true
				}
			case "interval":
				due, err := time.Parse(time.RFC3339, a.NextRun)
				if err == nil && !now.Before(due) {
					fire = true
					a.NextRun = now.Add(automationInterval(a.Trigger)).Format(time.RFC3339)
					changed = true
				}
			}
		}
		if fire && !s.busy[a.ID] {
			s.busy[a.ID] = true
			a.LastRun = now.Format(time.RFC3339)
			a.LastError = ""
			changed = true
			go s.execute(*a)
		}
	}
	for id, status := range current {
		s.states[id] = status
	}
	for id := range s.states {
		if _, ok := current[id]; !ok {
			delete(s.states, id)
		}
	}
	if changed {
		_ = s.saveLocked(items)
	}
}

func (s *automationStore) execute(a automation) {
	var runErr error
	for _, action := range a.Actions {
		instance, ok := s.manager.instanceByID(action.InstanceID)
		if !ok {
			runErr = fmt.Errorf(uiText("backend.automation.message012"), action.InstanceID)
			break
		}
		operation := action.Action
		if operation == "toggle" {
			operation, runErr = shortcutActionForStatus("toggle", instance.Status)
			if runErr != nil {
				break
			}
		}
		if operation == "start" {
			if instance.Status != statusRunning && instance.Status != statusStarting {
				runErr = s.manager.start(instance.ID)
			}
			if runErr == nil {
				runErr = s.awaitState(instance.ID, statusRunning)
			}
		} else {
			if instance.Status != statusStopped {
				runErr = s.manager.stop(instance.ID)
			}
			if runErr == nil {
				runErr = s.awaitState(instance.ID, statusStopped)
			}
		}
		if runErr != nil {
			break
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.items {
		if s.items[i].ID == a.ID {
			if runErr != nil {
				s.items[i].LastError = runErr.Error()
			}
			break
		}
	}
	s.busy[a.ID] = false
	_ = s.saveLocked(append([]automation{}, s.items...))
}

func (s *automationStore) awaitState(id, desired string) error {
	deadline := time.Now().Add(startTimeout)
	nextRemoteRefresh := time.Time{}
	for time.Now().Before(deadline) {
		instance, ok := s.manager.instanceByID(id)
		if !ok {
			return errors.New(uiText("backend.automation.message013"))
		}
		if instance.Status == desired {
			return nil
		}
		if instance.Status == statusException || instance.Status == statusUnavailable {
			return fmt.Errorf("task %s entered status %s: %s", instance.Name, instance.Status, instance.Error)
		}
		if instance.DeviceID != "" && time.Now().After(nextRemoteRefresh) {
			ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
			_ = s.manager.refreshRemoteStates(ctx, id)
			cancel()
			nextRemoteRefresh = time.Now().Add(2 * time.Second)
		}
		time.Sleep(300 * time.Millisecond)
	}
	return fmt.Errorf(uiText("backend.automation.message014"), id, desired)
}
