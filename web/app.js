import { resolveEchoIcon } from "/kit/components/icon.js";
import { createEchoButton } from "/kit/components/button/index.js";
import { createEchoLibraryCard } from "/kit/components/library-card/index.js";
import { createEchoTabs } from "/kit/components/tab/index.js";
import { createEchoField } from "/kit/components/input/index.js?v=20261014-select-field";
import { createEchoModal } from "/kit/components/modal/index.js";
import { createEchoMetric } from "/kit/components/metric/index.js";
import { createEchoSettingRow } from "/kit/components/setting-row/index.js";

await window.EchoManagerI18n?.ready;
const t = (path, variables) => window.EchoManagerI18n?.t(path, variables) ?? path;
const $ = (selector, root = document) => root.querySelector(selector);
const SETTINGS_CONFIG = window.ECHO_MANAGER_SETTINGS;
const taskList = $("#em-task-list");
const feedback = $("#em-toast-stack");
const MANAGER_PREFERENCES_KEY = SETTINGS_CONFIG.storageKeys.managerPreferences;
const SETTINGS_PANELS_KEY = SETTINGS_CONFIG.storageKeys.settingsPanels;
const ACCENT_PREFERENCE_KEY = SETTINGS_CONFIG.storageKeys.accentColor;
const DEFAULT_ACCENT_COLOR = SETTINGS_CONFIG.defaults.accentColor;
const START_TIMEOUT_RANGE = SETTINGS_CONFIG.appearance.startTimeoutRange;
const DEFAULT_START_TIMEOUT_SECONDS = SETTINGS_CONFIG.defaults.startTimeoutSeconds;
let accentPersistTimer = 0;

function loadAccentPreference() {
  try {
    const saved = localStorage.getItem(ACCENT_PREFERENCE_KEY) || DEFAULT_ACCENT_COLOR;
    return /^#[0-9a-f]{6}$/i.test(saved) ? saved.toLowerCase() : DEFAULT_ACCENT_COLOR;
  } catch {
    return DEFAULT_ACCENT_COLOR;
  }
}

function loadManagerPreferences() {
  const defaults = SETTINGS_CONFIG.defaults.managerPreferences;
  try {
    const saved = JSON.parse(localStorage.getItem(MANAGER_PREFERENCES_KEY) || "{}");
    return {
      confirmStop: typeof saved.confirmStop === "boolean" ? saved.confirmStop : defaults.confirmStop,
      confirmShortcut: typeof saved.confirmShortcut === "boolean" ? saved.confirmShortcut : defaults.confirmShortcut,
    };
  } catch {
    return defaults;
  }
}

function loadSettingsPanelState() {
  const defaults = SETTINGS_CONFIG.defaults.settingsPanels;
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_PANELS_KEY) || "{}");
    return Object.fromEntries(Object.entries(defaults).map(([key, expanded]) => [
      key,
      typeof saved[key] === "boolean" ? saved[key] : expanded,
    ]));
  } catch {
    return { ...defaults };
  }
}

function persistSettingsPanelState() {
  try { localStorage.setItem(SETTINGS_PANELS_KEY, JSON.stringify(state.settingsPanels)); } catch {}
}

const state = { instances: [], signature: "", devices: [], deviceSignature: "", connectingDeviceIds: new Set(), probingInstanceIds: new Set(), activeId: "", expandedInstanceIds: new Set(), pendingActions: new Map(), runtimeTimer: null, currentView: 0, theme: SETTINGS_CONFIG.defaults.theme, accentColor: loadAccentPreference(), startTimeoutSeconds: DEFAULT_START_TIMEOUT_SECONDS, savedStartTimeoutSeconds: DEFAULT_START_TIMEOUT_SECONDS, currentUser: "", modal: null, deleteModal: null, stopConfirmModal: null, logoutModal: null, managerShutdownModal: null, cropModal: null, cropCleanup: null, deviceModal: null, deviceDeleteModal: null, iconSources: new Map(), preferences: loadManagerPreferences(), settingsPanels: loadSettingsPanelState(), refreshing: false, draggingInstanceId: "", touchReorder: null, suppressCardClick: false };
const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
const portraitTaskCards = window.matchMedia("(max-width: 700px) and (orientation: portrait)");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

function showFeedback(message, kind = "info", link = null) {
  if (!message) return;
  const toast = document.createElement("div");
  toast.className = "toast em-toast";
  toast.dataset.kind = kind;
  toast.textContent = message;
  if (link) {
    const anchor = document.createElement("a");
    anchor.href = link;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.textContent = t("common.openPage");
    anchor.addEventListener("click", () => window.setTimeout(() => toast.remove(), 0));
    toast.append(anchor);
  }
  feedback.append(toast);
  window.requestAnimationFrame(() => toast.classList.add("show"));
  const duration = link ? 15000 : kind === "error" ? 4200 : kind === "success" ? 2800 : 2200;
  window.setTimeout(() => {
    toast.classList.remove("show");
    window.setTimeout(() => toast.remove(), 220);
  }, duration);
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  const response = await fetch(path, { ...options, headers, credentials: "same-origin", cache: "no-store" });
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401) window.location.assign("/login");
  if (!response.ok) throw new Error(payload.error || t("common.requestFailed", { status: response.status }));
  return payload;
}

function makeIconButton({ icon, label, className = "", color = null, variant = "default", disabled = false, onClick = null }) {
  return createEchoButton({
    icon,
    label,
    ariaLabel: label,
    title: label,
    size: "icon",
    color,
    variant,
    disabled,
    className,
    onClick,
  });
}

function createEmptyState(label = t("empty.instances"), description = "") {
  const emptyState = document.createElement("div");
  emptyState.className = "em-task-empty-state";
  emptyState.setAttribute("role", "status");
  emptyState.setAttribute("aria-label", label);
  const icon = document.createElement("img");
  icon.className = "em-symbol";
  icon.src = resolveEchoIcon("square.dashed");
  icon.alt = "";
  icon.setAttribute("aria-hidden", "true");
  emptyState.append(icon);
  if (description) {
    const copy = document.createElement("p");
    copy.className = "em-task-empty-state__copy";
    copy.textContent = description;
    emptyState.append(copy);
  }
  return emptyState;
}

function statusLabel(status) {
  return ({
    stopped: t("status.stopped"),
    starting: t("status.starting"),
    running: t("status.running"),
    stopping: t("status.stopping"),
    exception: t("status.exception"),
    unavailable: t("status.unavailable"),
  })[status] || t("common.unknownStatus");
}

function instanceDisplayStatus(instance) {
  return instance.deviceId && state.devices.find((device) => device.id === instance.deviceId)?.status === "offline"
    ? "unavailable"
    : instance.status;
}

function cardActions(instance) {
  const actions = document.createElement("div");
  actions.className = "em-task-actions echo-modal__footer";
  const processOwned = instance.pid > 0;
  const isRemoteInstance = instance.deviceId && instance.deviceId !== "local";
  const remoteMayBeAdopted = isRemoteInstance && ["running", "exception"].includes(instance.status);
  const isActive = processOwned || ["starting", "running", "stopping"].includes(instance.status)
    || (isRemoteInstance && instance.status === "exception");
  const action = isActive ? "stop" : "start";
  const isOneShot = instance.taskType === "oneShot";
  if (isOneShot) actions.classList.add("em-task-actions--one-shot");
  const offline = Boolean(instance.deviceId && state.devices.find((device) => device.id === instance.deviceId)?.status === "offline");
  const actionBusy = state.pendingActions.get(instance.id) === action
    || instance.status === "stopping"
    || (instance.status === "starting" && !processOwned);
  actions.append(
    makeIconButton({
      icon: action === "stop" ? "stop.fill" : "play.fill",
      label: action === "stop" ? t("common.stop") : t("common.start"),
      color: action === "stop" ? "red" : "blue",
      className: `em-task-action em-task-action--${action}`,
      disabled: offline || actionBusy || (action === "start" ? instance.status === "unavailable" : !processOwned && !remoteMayBeAdopted),
      onClick: (event) => runAction(instance, action, event),
    }),
    makeIconButton({
      icon: "pencil", label: t("common.edit"), color: "green", className: "em-task-action em-task-action--edit",
      disabled: !offline && (isActive || processOwned),
      onClick: () => openInstanceEditor(instance),
    }),
    ...(!isOneShot ? [makeIconButton({
      icon: "arrow.turn.up.right", label: t("common.openPage"), color: "gray", className: "em-task-action em-task-action--open",
      disabled: offline || instance.status !== "running",
      onClick: () => openInstancePage(instance),
    })] : []),
  );
  return actions;
}

function formatRuntime(startedAt) {
  const start = Date.parse(startedAt || "");
  if (!Number.isFinite(start)) return t("common.notRunning");
  const totalSeconds = Math.max(0, Math.floor((Date.now() - start) / 1000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  const clock = [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
  return days ? t("instance.runtimeDays", { days, clock }) : clock;
}

function createInstanceDetails(instance) {
  const details = document.createElement("div");
  details.className = "em-task-details";
  details.setAttribute("aria-hidden", "true");
  details.inert = true;

  const metrics = document.createElement("div");
  metrics.className = "em-task-details-grid";
  const running = instance.pid > 0;
  const runtime = createEchoMetric({ icon: instance.taskType === "oneShot" ? "arrow.counterclockwise" : "clock", label: instance.taskType === "oneShot" ? t("instance.runCount") : t("instance.runtime"), value: instance.taskType === "oneShot" ? String(instance.runCount || 0) : running ? formatRuntime(instance.startedAt) : t("common.notRunning") });
  if (running && instance.startedAt) runtime.dataset.runtimeStartedAt = instance.startedAt;

  const parameter = instance.taskType === "oneShot" ? (() => { const metric = document.createElement("label"); metric.className = "em-one-shot-parameter"; const input = document.createElement("input"); input.type = "text"; input.value = instance.executionTarget || ""; input.placeholder = t("instance.parametersPlaceholder"); input.setAttribute("aria-label", t("instance.parameters")); input.addEventListener("click", (event) => event.stopPropagation()); input.addEventListener("change", async () => { const payload = { ...instance, executionTarget: input.value }; for (const key of ["status", "pid", "actualPort", "startedAt", "lastExitCode", "error"]) delete payload[key]; try { await api(`/api/instances/${instance.id}`, { method: "PUT", body: JSON.stringify(payload) }); await loadInstances(true); } catch (error) { showFeedback(error.message, "error"); input.value = instance.executionTarget || ""; } }); metric.append(input); return metric; })() : null;
  metrics.append(createEchoMetric({ icon: "waveform.path.ecg", label: t("instance.state"), value: statusLabel(instanceDisplayStatus(instance)) }), runtime);
  if (instance.taskType !== "oneShot") metrics.append(createEchoMetric({ icon: "number", label: t("instance.pid"), value: instance.pid ? t("instance.pidValue", { pid: instance.pid }) : t("common.notAssigned") }), createEchoMetric({ icon: "network", label: t("instance.port"), value: t("common.portValue", { port: instance.actualPort || instance.configuredPort }) }));
  if (parameter) details.append(parameter);
  details.append(metrics);
  if (instance.taskType === "oneShot") details.classList.add("em-task-details--one-shot");

  const offlineDevice = Boolean(instance.deviceId && state.devices.find((device) => device.id === instance.deviceId)?.status === "offline");
  if (!offlineDevice && instance.error && ["exception", "unavailable"].includes(instance.status)) {
    const error = document.createElement("section");
    error.className = "em-task-error";
    const message = document.createElement("div");
    message.className = "em-task-error-message";
    message.textContent = instance.error;
    error.append(message);
    details.append(error);
  }

  return details;
}

function installDetailsLifecycle(details, instanceID) {
  details.addEventListener("transitionend", (event) => {
    if (event.target !== details || event.propertyName !== "height") return;
    if (state.expandedInstanceIds.has(instanceID)) {
      if (!details.classList.contains("is-closing")) details.style.height = "auto";
      return;
    }
    if (details.classList.contains("is-closing")) {
      details.remove();
      syncRuntimeTimer();
    }
  });
}

function toggleInstanceDetails(card, instance, expanded) {
  let details = card.querySelector(".em-task-details");
  const rowGap = Number.parseFloat(getComputedStyle(card).rowGap) || 0;

  if (expanded) {
    if (!details) {
      details = createInstanceDetails(instance);
      installDetailsLifecycle(details, instance.id);
      details.classList.add("is-expanded");
      details.setAttribute("aria-hidden", "false");
      details.inert = false;
      details.style.height = "0px";
      details.style.marginTop = `${-rowGap}px`;
      details.style.opacity = "0";
      card.append(details);
      void details.offsetHeight;
    } else {
      const currentHeight = details.getBoundingClientRect().height;
      const style = getComputedStyle(details);
      details.style.height = `${currentHeight}px`;
      details.style.marginTop = style.marginTop;
      details.style.opacity = style.opacity;
      details.classList.remove("is-closing");
      details.classList.add("is-expanded");
      details.setAttribute("aria-hidden", "false");
      details.inert = false;
      void details.offsetHeight;
    }

    const style = getComputedStyle(details);
    const borderHeight = (Number.parseFloat(style.borderTopWidth) || 0) + (Number.parseFloat(style.borderBottomWidth) || 0);
    const targetHeight = details.scrollHeight + borderHeight;
    window.requestAnimationFrame(() => {
      if (!state.expandedInstanceIds.has(instance.id) || !details.isConnected) return;
      details.style.height = `${targetHeight}px`;
      details.style.marginTop = "0px";
      details.style.opacity = "1";
    });
    return;
  }

  if (!details) return;
  const currentHeight = details.getBoundingClientRect().height;
  if (currentHeight < 1) {
    details.remove();
    return;
  }
  const style = getComputedStyle(details);
  details.style.height = `${currentHeight}px`;
  details.style.marginTop = style.marginTop;
  details.style.opacity = style.opacity;
  details.setAttribute("aria-hidden", "true");
  details.inert = true;
  details.classList.add("is-closing");
  void details.offsetHeight;
  window.requestAnimationFrame(() => {
    if (state.expandedInstanceIds.has(instance.id) || !details.isConnected) return;
    details.style.height = "0px";
    details.style.marginTop = `${-rowGap}px`;
    details.style.opacity = "0";
  });
}

function transitionPortraitCard(card, instance, expanded) {
  const main = $(".echo-library-card__main", card);
  const action = $(".em-task-action", card);
  const moving = [main, action];
  const firstHeight = card.getBoundingClientRect().height;
  const firstPositions = moving.map((element) => element.getBoundingClientRect());
  for (const animation of card.getAnimations({ subtree: true })) {
    if (animation.id === "task-disclosure") animation.cancel();
  }
  card.classList.toggle("is-expanded", expanded);
  $(".em-task-details", card)?.remove();
  if (expanded) {
    const details = createInstanceDetails(instance);
    installDetailsLifecycle(details, instance.id);
    details.classList.add("is-expanded");
    details.setAttribute("aria-hidden", "false");
    details.inert = false;
    Object.assign(details.style, { height: "auto", opacity: "1" });
    card.append(details);
  }
  card.classList.remove("em-task-card--transitioning");
  if (reducedMotion.matches) return Promise.resolve();

  const lastHeight = card.offsetHeight;
  const lastPositions = moving.map((element) => element.getBoundingClientRect());
  const options = { id: "task-disclosure", duration: 180, easing: "cubic-bezier(0.23, 1, 0.32, 1)" };
  card.classList.add("em-task-card--transitioning");
  const height = card.animate([{ height: `${firstHeight}px` }, { height: `${lastHeight}px` }], options);
  moving.forEach((element, index) => {
    const first = firstPositions[index];
    const last = lastPositions[index];
    element.animate([
      { transform: `translate(${first.left - last.left}px, ${first.top - last.top}px)` },
      { transform: "translate(0, 0)" },
    ], options);
  });
  if (expanded) {
    card.querySelectorAll(".echo-library-card__path, .em-task-action--edit, .em-task-action--open, .em-task-details").forEach((element) => {
      element.animate([{ opacity: 0 }, { opacity: getComputedStyle(element).opacity }], options);
    });
  }
  return height.finished.then(() => {
    card.classList.remove("em-task-card--transitioning");
    if (card.isConnected) renderInstances(state.instances);
  }, () => {});
}

function updateExpandedRuntimes() {
  taskList.querySelectorAll(".em-task-details.is-expanded:not(.is-closing) [data-runtime-started-at]").forEach((metric) => {
    const value = metric.querySelector(".echo-metric__value");
    if (value) value.textContent = formatRuntime(metric.dataset.runtimeStartedAt);
  });
}

function syncRuntimeTimer() {
  const hasRunningDetails = taskList.querySelector(".em-task-details.is-expanded:not(.is-closing) [data-runtime-started-at]");
  if (hasRunningDetails && state.runtimeTimer === null) {
    state.runtimeTimer = window.setInterval(updateExpandedRuntimes, 1000);
  } else if (!hasRunningDetails && state.runtimeTimer !== null) {
    window.clearInterval(state.runtimeTimer);
    state.runtimeTimer = null;
  }
}

function instancePageURL(rawHost, port) {
  const normalizedHost = String(rawHost).trim().replace(/^\[|\]$/g, "");
  const host = normalizedHost.includes(":") ? `[${normalizedHost}]` : normalizedHost;
  const protocol = window.location.protocol === "https:" ? "https:" : "http:";
  return `${protocol}//${host}:${port}`;
}

function openInstancePage(instance) {
  const remote = instance.deviceId && instance.deviceId !== "local";
  const host = remote ? instance.deviceAddress : window.location.hostname;
  if (!host) {
    showFeedback(t("instance.openPageUnavailable"), "error");
    return;
  }
  window.open(instancePageURL(host, instance.actualPort || instance.configuredPort), "_blank", "noopener,noreferrer");
}

function beginTaskReorder(instanceID, card) {
  if (state.draggingInstanceId) return;
  state.draggingInstanceId = instanceID;
  taskList.classList.add("em-task-list--reordering");
  card.classList.add("dragging");
  state.signature = "";
}

function moveTaskCardAtPoint(clientX, clientY) {
  const card = [...taskList.children].find((item) => item.dataset.instanceId === state.draggingInstanceId);
  if (!card) return;
  const target = document.elementFromPoint(clientX, clientY)?.closest(".em-task-card")
    || document.elementFromPoint(window.innerWidth / 2, clientY)?.closest(".em-task-card");
  if (!target || target === card || target.parentElement !== taskList) return;
  taskList.querySelectorAll(".drag-over").forEach((item) => item.classList.remove("drag-over"));
  target.classList.add("drag-over");
  const insertBefore = clientY < target.getBoundingClientRect().top + target.offsetHeight / 2
    ? target
    : target.nextElementSibling;
  taskList.insertBefore(card, insertBefore);
}

function finishTaskReorder(card, instanceID) {
  if (state.draggingInstanceId !== instanceID) return;
  state.draggingInstanceId = "";
  state.touchReorder = null;
  taskList.classList.remove("em-task-list--reordering");
  taskList.querySelectorAll(".drag-over").forEach((item) => item.classList.remove("drag-over"));
  card?.classList.remove("dragging");

  const ids = [...taskList.querySelectorAll(".em-task-card")].map((item) => item.dataset.instanceId);
  const currentIds = state.instances.map((instance) => instance.id);
  if (ids.length !== currentIds.length || ids.some((id) => !id)) {
    state.signature = "";
    renderInstances(state.instances);
    return;
  }
  const byID = new Map(state.instances.map((instance) => [instance.id, instance]));
  state.instances = ids.map((id) => byID.get(id)).filter(Boolean);
  state.signature = "";
  renderInstances(state.instances);
  if (ids.every((id, index) => id === currentIds[index])) return;

  state.suppressCardClick = true;
  window.setTimeout(() => { state.suppressCardClick = false; }, 500);
  void api("/api/instances/order", { method: "PUT", body: JSON.stringify({ ids }) })
    .then((result) => {
      state.instances = result.instances || state.instances;
      renderInstances(state.instances);
    })
    .catch((error) => {
      showFeedback(error.message || t("instance.orderSaveFailed"), "error");
      void loadInstances(true);
    });
}

function installTaskReordering(card, instance) {
  card.addEventListener("dragover", (event) => {
    if (!state.draggingInstanceId || state.draggingInstanceId === instance.id) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    moveTaskCardAtPoint(event.clientX, event.clientY);
  });
  card.addEventListener("drop", (event) => {
    if (!state.draggingInstanceId) return;
    event.preventDefault();
    moveTaskCardAtPoint(event.clientX, event.clientY);
  });

  card.addEventListener("touchstart", (event) => {
    if (event.touches.length !== 1 || event.target.closest("button, input, a, .echo-library-card__logo, .em-task-details")) return;
    const touch = event.touches[0];
    const pending = { id: instance.id, card, x: touch.clientX, y: touch.clientY, active: false, timer: 0 };
    state.touchReorder = pending;
    pending.timer = window.setTimeout(() => {
      if (state.touchReorder !== pending) return;
      pending.active = true;
      beginTaskReorder(instance.id, card);
    }, 280);
  }, { passive: true });
  card.addEventListener("touchmove", (event) => {
    const pending = state.touchReorder;
    if (!pending) return;
    if (!pending.active) {
      const touch = event.touches[0];
      if (!touch || Math.hypot(touch.clientX - pending.x, touch.clientY - pending.y) > 10) {
        window.clearTimeout(pending.timer);
        state.touchReorder = null;
      }
      return;
    }
    event.preventDefault();
    const touch = event.touches[0];
    if (touch) moveTaskCardAtPoint(touch.clientX, touch.clientY);
  }, { passive: false });
  const finishTouchReorder = () => {
    const pending = state.touchReorder;
    if (!pending) return;
    window.clearTimeout(pending.timer);
    if (!pending.active) {
      state.touchReorder = null;
      return;
    }
    state.suppressCardClick = true;
    window.setTimeout(() => { state.suppressCardClick = false; }, 500);
    finishTaskReorder(card, instance.id);
  };
  card.addEventListener("touchend", finishTouchReorder, { passive: false });
  card.addEventListener("touchcancel", finishTouchReorder, { passive: false });
}

function renderInstances(instances) {
  $("#em-current-origin").textContent = window.location.origin;
  $("#em-instance-count").textContent = t("common.serviceCount", { count: instances.length });
  const signature = instanceRenderSignature(instances);
  if (state.draggingInstanceId) {
    state.signature = "";
    return;
  }
  if (signature === state.signature || $(".em-task-card--transitioning", taskList)) return;
  state.signature = signature;
  taskList.replaceChildren();
  if (!instances.length) {
    taskList.classList.add("em-task-list--empty");
    state.expandedInstanceIds.clear();
    for (const cached of state.iconSources.values()) URL.revokeObjectURL(cached.objectURL);
    state.iconSources.clear();
    taskList.append(createEmptyState(t("empty.instances"), t("empty.instancesHint")));
    syncRuntimeTimer();
    return;
  }
  taskList.classList.remove("em-task-list--empty");
  const instanceIDs = new Set(instances.map((instance) => instance.id));
  for (const id of state.expandedInstanceIds) {
    if (!instanceIDs.has(id)) state.expandedInstanceIds.delete(id);
  }
  for (const [id, cached] of state.iconSources) {
    if (!instanceIDs.has(id)) {
      URL.revokeObjectURL(cached.objectURL);
      state.iconSources.delete(id);
    }
  }
  if (!instances.some((item) => item.id === state.activeId)) state.activeId = instances[0].id;

  for (const instance of instances) {
    const card = createEchoLibraryCard({
      logo: "/static/assets/task-compass.png",
      icon: "app.badge",
      title: instance.name,
      addition: instance.description || `${instance.deviceName || t("common.local")} · ${instance.executablePath}`,
      attachment: [],
      content: [() => cardActions(instance)],
      active: state.activeId === instance.id,
      available: true,
      draggable: true,
      onDragStart: (event, draggedCard) => {
        if (event.target.closest("button, input, .echo-library-card__logo, .em-task-details")) {
          event.preventDefault();
          draggedCard.classList.remove("dragging");
          return;
        }
        beginTaskReorder(instance.id, draggedCard);
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", instance.id);
        }
      },
      onDragEnd: (event, draggedCard) => finishTaskReorder(draggedCard, instance.id),
      onClick: (event) => {
        if (state.suppressCardClick) {
          event.preventDefault();
          return;
        }
        if (event.target.closest("button, .em-task-details")) return;
        state.activeId = instance.id;
        taskList.querySelectorAll(".em-task-card").forEach((itemCard) => {
          const active = itemCard.dataset.instanceId === state.activeId;
          itemCard.classList.toggle("active", active);
          itemCard.setAttribute("aria-pressed", String(active));
        });
        const expanded = !state.expandedInstanceIds.has(instance.id);
        if (expanded) state.expandedInstanceIds.add(instance.id);
        else state.expandedInstanceIds.delete(instance.id);
        card.setAttribute("aria-expanded", String(expanded));
        if (portraitTaskCards.matches) {
          const transition = transitionPortraitCard(card, instance, expanded);
          if (expanded && instance.deviceId && instance.deviceId !== "local") {
            void transition.then(() => {
              if (card.isConnected && card.getAttribute("aria-expanded") === "true" && !card.classList.contains("em-task-card--transitioning")) {
                void refreshInstanceOnDemand(instance);
              }
            });
          }
        } else {
          card.classList.toggle("is-expanded", expanded);
          toggleInstanceDetails(card, instance, expanded);
          if (instance.deviceId && instance.deviceId !== "local") void refreshInstanceOnDemand(instance);
        }
        syncRuntimeTimer();
      },
    });
    card.classList.add("em-task-card");
    if (instance.taskType === "oneShot") card.classList.add("em-task-card--one-shot");
    const offline = Boolean(instance.deviceId && state.devices.find((device) => device.id === instance.deviceId)?.status === "offline");
    if (offline) card.classList.add("em-task-card--device-offline");
    const cardState = offline || instance.status === "unavailable" ? "stopped"
      : instance.status === "running"
      ? "running"
      : ["starting", "stopping"].includes(instance.status) ? "starting" : "stopped";
    card.classList.add(`em-task-card--${cardState}`);
    card.dataset.instanceId = instance.id;
    installTaskReordering(card, instance);
    const detailsExpanded = state.expandedInstanceIds.has(instance.id);
    card.classList.toggle("is-expanded", detailsExpanded);
    card.setAttribute("aria-expanded", String(detailsExpanded));
    if (detailsExpanded) {
      const details = createInstanceDetails(instance);
      installDetailsLifecycle(details, instance.id);
      details.classList.add("is-expanded");
      details.setAttribute("aria-hidden", "false");
      details.inert = false;
      details.style.height = "auto";
      details.style.marginTop = "0px";
      details.style.opacity = "1";
      card.append(details);
    }
    const connecting = state.probingInstanceIds.has(instance.id);
    const visibleStatus = connecting ? t("status.connecting") : statusLabel(instanceDisplayStatus(instance));
    card.setAttribute("aria-label", instance.taskType === "oneShot"
      ? `${instance.name}，${visibleStatus}，${instance.executablePath}`
      : t("instance.aria", { name: instance.name, status: visibleStatus, port: instance.configuredPort, path: instance.executablePath }));
    card.querySelector(".echo-library-card__name")?.setAttribute("data-port", instance.taskType === "oneShot" ? "" : String(instance.configuredPort));
    card.querySelector(".echo-library-card__name")?.insertAdjacentHTML("afterend", `<span class="em-status em-status--${connecting ? "connecting" : escapeAttribute(instanceDisplayStatus(instance))}">${escapeHTML(visibleStatus)}</span>`);
    loadTaskIcon(instance).then((iconURL) => {
      if (!iconURL || !card.isConnected) return;
      const image = card.querySelector(".echo-library-card__logo img");
      if (image) image.src = iconURL;
    });
    installTaskIconEditor(card, instance);
    taskList.append(card);
  }
  syncRuntimeTimer();
}

function instanceRenderSignature(instances) {
  const pendingActions = [...state.pendingActions.entries()].sort(([left], [right]) => left.localeCompare(right));
  return JSON.stringify({ instances, pendingActions, probingInstanceIds: [...state.probingInstanceIds].sort() });
}

async function loadTaskIcon(instance) {
  if (!instance?.iconURL) return null;
  const cached = state.iconSources.get(instance.id);
  if (cached?.url === instance.iconURL) return cached.objectURL;
  if (cached) {
    URL.revokeObjectURL(cached.objectURL);
    state.iconSources.delete(instance.id);
  }
  try {
    const response = await fetch(instance.iconURL, { credentials: "same-origin", cache: "force-cache" });
    if (!response.ok) throw new Error(t("error.readTaskIconWithStatus", { status: response.status }));
    const objectURL = URL.createObjectURL(await response.blob());
    const existing = state.iconSources.get(instance.id);
    if (existing) URL.revokeObjectURL(existing.objectURL);
    state.iconSources.set(instance.id, { url: instance.iconURL, objectURL });
    return objectURL;
  } catch (error) {
    console.warn(t("error.readTaskIcon"), error);
    return null;
  }
}

function installTaskIconEditor(card, instance) {
  const logo = card.querySelector(".echo-library-card__logo");
  if (!logo) return;
  installTaskIconPicker(logo, instance);
}

function installTaskIconPicker(trigger, instance) {
  trigger.classList.add("em-task-logo-editable");
  trigger.tabIndex = 0;
  trigger.setAttribute("role", "button");
  trigger.setAttribute("aria-label", t("instance.changeIcon", { name: instance.name }));
  trigger.title = t("instance.changeIconTitle");
  const openPicker = (event) => {
    event?.preventDefault();
    event?.stopPropagation();
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = "image/*";
    picker.hidden = true;
    picker.addEventListener("change", () => {
      const file = picker.files?.[0];
      picker.remove();
      if (!file) return;
      if (!file.type.startsWith("image/")) {
        showFeedback(t("error.chooseImage"), "error");
        return;
      }
      if (file.size > 20 * 1024 * 1024) {
        showFeedback(t("error.imageTooLarge"), "error");
        return;
      }
      openTaskIconCrop(instance, file, trigger);
    }, { once: true });
    picker.addEventListener("cancel", () => picker.remove(), { once: true });
    document.body.append(picker);
    picker.click();
  };
  trigger.addEventListener("click", openPicker);
  trigger.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    openPicker(event);
  });
}

function openTaskIconCrop(instance, file, trigger) {
  state.cropModal?.echoModal?.destroy();
  const objectURL = URL.createObjectURL(file);
  const content = document.createElement("div");
  content.className = "em-icon-crop-content";
  const stage = document.createElement("div");
  stage.className = "em-icon-crop-stage";
  stage.setAttribute("aria-label", t("instance.cropAria"));
  const image = document.createElement("img");
  image.alt = t("instance.cropPreview");
  stage.append(image);

  const rangeLabel = document.createElement("label");
  rangeLabel.className = "em-icon-crop-range-label";
  rangeLabel.htmlFor = "em-icon-crop-zoom";
  rangeLabel.textContent = t("instance.zoom");
  const range = document.createElement("input");
  range.id = "em-icon-crop-zoom";
  range.type = "range";
  range.min = "1";
  range.max = "3";
  range.step = "0.01";
  range.value = "1";
  const zoomValue = document.createElement("output");
  zoomValue.htmlFor = range.id;
  zoomValue.textContent = "100%";
  const toolbar = document.createElement("div");
  toolbar.className = "em-icon-crop-toolbar";
  const zoomOut = makeIconButton({ icon: "minus", label: t("instance.zoomOut"), className: "em-icon-crop-tool" });
  const zoomIn = makeIconButton({ icon: "plus", label: t("instance.zoomIn"), className: "em-icon-crop-tool" });
  const reset = makeIconButton({ icon: "arrow.counterclockwise", label: t("instance.reset"), className: "em-icon-crop-tool" });
  const rangeGroup = document.createElement("div");
  rangeGroup.className = "em-icon-crop-range";
  rangeGroup.append(rangeLabel, range, zoomValue);
  toolbar.append(zoomOut, rangeGroup, zoomIn, reset);
  const hint = document.createElement("p");
  hint.className = "em-icon-crop-hint";
  hint.textContent = t("instance.cropHint");
  content.append(stage, toolbar, hint);

  let cropModal;
  let disposed = false;
  const crop = {
    x: 0, y: 0, zoom: 1, dragging: false, sx: 0, sy: 0, ox: 0, oy: 0,
    naturalWidth: 0, naturalHeight: 0, baseScale: 1, stageSize: 0,
    pointers: new Map(), pinchDistance: 0, pinchZoom: 1,
  };
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const pointerDistance = () => {
    const points = [...crop.pointers.values()];
    return points.length < 2 ? 0 : Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
  };
  const clampOffset = () => {
    if (!crop.naturalWidth || !crop.naturalHeight || !crop.stageSize) return;
    const width = crop.naturalWidth * crop.baseScale * crop.zoom;
    const height = crop.naturalHeight * crop.baseScale * crop.zoom;
    const centeredX = (crop.stageSize - width) / 2;
    const centeredY = (crop.stageSize - height) / 2;
    crop.x = clamp(crop.x, crop.stageSize - width - centeredX, -centeredX);
    crop.y = clamp(crop.y, crop.stageSize - height - centeredY, -centeredY);
  };
  const apply = () => {
    if (!crop.naturalWidth || !crop.naturalHeight) return;
    crop.stageSize = stage.getBoundingClientRect().width || 280;
    crop.baseScale = Math.max(crop.stageSize / crop.naturalWidth, crop.stageSize / crop.naturalHeight);
    clampOffset();
    const width = crop.naturalWidth * crop.baseScale * crop.zoom;
    const height = crop.naturalHeight * crop.baseScale * crop.zoom;
    image.style.width = `${width}px`;
    image.style.height = `${height}px`;
    image.style.left = `${(crop.stageSize - width) / 2 + crop.x}px`;
    image.style.top = `${(crop.stageSize - height) / 2 + crop.y}px`;
    range.value = String(crop.zoom);
    zoomValue.textContent = `${Math.round(crop.zoom * 100)}%`;
  };
  const setZoom = (value) => {
    crop.zoom = clamp(Number(value) || 1, Number(range.min), Number(range.max));
    apply();
  };
  const closeCrop = () => {
    if (disposed) return;
    disposed = true;
    URL.revokeObjectURL(objectURL);
    window.removeEventListener("resize", apply);
    state.cropCleanup = null;
    state.cropModal = null;
    cropModal?.echoModal?.destroy();
  };
  const cancel = makeTextAction({ label: t("common.cancel"), icon: "xmark", color: "gray", onClick: closeCrop });
  const save = makeTextAction({ label: t("instance.useIcon"), icon: "checkmark", color: "blue", onClick: saveCrop });
  cropModal = createEchoModal({
    id: "em-icon-crop-modal",
    icon: "photo",
    title: t("instance.cropTitle"),
    addition: t("instance.cropAddition"),
    content,
    actions: [cancel, save],
    className: "em-icon-crop-modal",
    overlayClassName: "em-editor-overlay",
  });
  state.cropModal = cropModal;
  $("#em-modal-root").append(cropModal);
  cropModal.echoModal.open(trigger);
  image.addEventListener("load", () => {
    crop.naturalWidth = image.naturalWidth;
    crop.naturalHeight = image.naturalHeight;
    apply();
  }, { once: true });
  image.addEventListener("error", () => {
    showFeedback(t("error.imageReadFailed"), "error");
    closeCrop();
  }, { once: true });
  image.src = objectURL;
  window.addEventListener("resize", apply);
  range.addEventListener("input", () => setZoom(range.value));
  zoomOut.addEventListener("click", () => setZoom(crop.zoom - 0.1));
  zoomIn.addEventListener("click", () => setZoom(crop.zoom + 0.1));
  reset.addEventListener("click", () => { crop.x = 0; crop.y = 0; setZoom(1); });
  stage.addEventListener("wheel", (event) => {
    event.preventDefault();
    setZoom(crop.zoom + (event.deltaY < 0 ? 0.08 : -0.08));
  }, { passive: false });
  stage.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    stage.setPointerCapture(event.pointerId);
    crop.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (crop.pointers.size > 1) {
      crop.dragging = false;
      crop.pinchDistance = pointerDistance();
      crop.pinchZoom = crop.zoom;
      return;
    }
    crop.dragging = true;
    crop.sx = event.clientX;
    crop.sy = event.clientY;
    crop.ox = crop.x;
    crop.oy = crop.y;
  });
  stage.addEventListener("pointermove", (event) => {
    if (!crop.pointers.has(event.pointerId)) return;
    crop.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (crop.pointers.size > 1) {
      const distance = pointerDistance();
      if (crop.pinchDistance > 0 && distance > 0) setZoom(crop.pinchZoom * distance / crop.pinchDistance);
      return;
    }
    if (crop.dragging) {
      crop.x = crop.ox + event.clientX - crop.sx;
      crop.y = crop.oy + event.clientY - crop.sy;
      apply();
    }
  });
  const releasePointer = (event) => {
    crop.pointers.delete(event.pointerId);
    crop.dragging = false;
    try { stage.releasePointerCapture(event.pointerId); } catch {}
    if (crop.pointers.size === 1) {
      const point = [...crop.pointers.values()][0];
      crop.dragging = true;
      crop.sx = point.x;
      crop.sy = point.y;
      crop.ox = crop.x;
      crop.oy = crop.y;
    }
  };
  stage.addEventListener("pointerup", releasePointer);
  stage.addEventListener("pointercancel", releasePointer);
  state.cropCleanup = closeCrop;
  cropModal.addEventListener("click", (event) => {
    if (event.target === cropModal) window.setTimeout(closeCrop, 0);
  });

  async function saveCrop() {
    if (!crop.naturalWidth || !crop.naturalHeight || save.disabled) return;
    save.disabled = true;
    try {
      const size = 512;
      const scale = crop.baseScale * crop.zoom;
      const cropSize = Math.min(crop.naturalWidth, crop.naturalHeight, crop.stageSize / scale);
      const offsetX = (crop.stageSize - crop.naturalWidth * scale) / 2 + crop.x;
      const offsetY = (crop.stageSize - crop.naturalHeight * scale) / 2 + crop.y;
      const sourceX = clamp(-offsetX / scale, 0, crop.naturalWidth - cropSize);
      const sourceY = clamp(-offsetY / scale, 0, crop.naturalHeight - cropSize);
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext("2d");
      if (!context) throw new Error(t("error.canvasFailed"));
      context.drawImage(image, sourceX, sourceY, cropSize, cropSize, 0, 0, size, size);
      const iconData = canvas.toDataURL("image/png");
      const updated = await api(`/api/instances/${instance.id}/icon`, { method: "POST", body: JSON.stringify({ iconData }) });
      instance.iconURL = updated.iconURL;
      const iconURL = await loadTaskIcon(updated);
      const triggerImage = trigger?.querySelector("img");
      if (iconURL && triggerImage) triggerImage.src = iconURL;
      closeCrop();
      showFeedback(t("instance.iconUpdated"), "success");
      await loadInstances(true);
    } catch (error) {
      showFeedback(error.message || t("instance.iconUpdateFallback"), "error");
      save.disabled = false;
    }
  }
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function escapeAttribute(value) {
  return String(value).replace(/[^a-z0-9_-]/gi, "");
}

async function refreshInstances(silent = false, instanceID = "") {
  try {
    const query = instanceID ? `?instance=${encodeURIComponent(instanceID)}` : "";
    const response = await api(`/api/instances/refresh${query}`, { method: "POST" });
    state.instances = (response.instances || []).map((updated) => {
      const previous = state.instances.find((item) => item.id === updated.id);
      if (state.pendingActions.get(updated.id) === "start" && updated.status === "stopped" && previous?.status === "starting") {
        return {
          ...updated,
          status: "starting",
          pid: previous.pid || updated.pid,
          actualPort: previous.actualPort || updated.actualPort,
          startedAt: previous.startedAt || updated.startedAt,
          error: previous.error || t("instance.waitingRemote"),
        };
      }
      if (state.pendingActions.get(updated.id) === "start" && updated.pid > 0) {
        state.pendingActions.delete(updated.id);
      }
      return updated;
    });
    renderInstances(state.instances);
    return true;
  } catch (error) {
    if (!silent) showFeedback(error.message, "error");
    return false;
  } finally {
    if (state.signature) {
      const signature = instanceRenderSignature(state.instances);
      if (signature !== state.signature) renderInstances(state.instances);
    }
  }
}

async function loadInstances(silent = false) {
  try {
    const response = await api("/api/instances");
    state.instances = response.instances || [];
    renderInstances(state.instances);
    return true;
  } catch (error) {
    if (!silent) showFeedback(error.message, "error");
    return false;
  }
}

async function refreshInstanceOnDemand(instance) {
  if (!instance?.id || state.probingInstanceIds.has(instance.id)) return;
  const deviceID = instance.deviceId;
  state.probingInstanceIds.add(instance.id);
  state.connectingDeviceIds.add(deviceID);
  state.signature = "";
  state.deviceSignature = "";
  renderInstances(state.instances);
  renderDevices(state.devices);
  try {
    if (!await refreshInstances(true, instance.id)) await loadInstances(true);
  } finally {
    state.probingInstanceIds.delete(instance.id);
    state.connectingDeviceIds.delete(deviceID);
    state.signature = "";
    state.deviceSignature = "";
    renderInstances(state.instances);
    await refreshDevices(true);
  }
}

function updateInstanceSnapshot(instance) {
  if (!instance?.id) return;
  const index = state.instances.findIndex((item) => item.id === instance.id);
  if (index < 0) return;
  state.instances = state.instances.map((item) => item.id === instance.id ? instance : item);
  renderInstances(state.instances);
}

function updateInstanceState(instanceID, changes) {
  const instance = state.instances.find((item) => item.id === instanceID);
  if (!instance) return;
  updateInstanceSnapshot({ ...instance, ...changes });
}

async function runAction(instance, action, event) {
  const button = event?.currentTarget;
  if (action === "stop" && state.preferences.confirmStop) {
    openStopConfirmation(instance, button);
    return;
  }
  await performAction(instance, action, button);
}

async function performAction(instance, action, button) {
  if (button) button.disabled = true;
  state.pendingActions.set(instance.id, action);
  showFeedback(action === "start" ? t("instance.starting", { name: instance.name }) : t("instance.stopping", { name: instance.name }), "info");
  updateInstanceState(instance.id, {
    status: action === "start" ? "starting" : "stopping",
    error: action === "start" ? t("instance.waitingPort") : t("instance.stoppingRemote"),
  });
  let startRequestPending = false;
  let startRefreshLoop = null;
  try {
    let result;
    if (action === "start") {
      startRequestPending = true;
      const startRequest = api(`/api/instances/${instance.id}/${action}`, { method: "POST" });
      startRefreshLoop = refreshWhileStartRequestIsPending(instance.id, () => startRequestPending);
      result = await startRequest;
      startRequestPending = false;
      const refreshedDuringStart = await startRefreshLoop;
      if (!refreshedDuringStart && result.instance) updateInstanceSnapshot(result.instance);
    } else {
      result = await api(`/api/instances/${instance.id}/${action}`, { method: "POST" });
      if (result.instance) {
        updateInstanceSnapshot(result.instance);
      } else if (result.status) {
        updateInstanceState(instance.id, {
          status: result.status,
          ...(result.status === "stopped" ? { pid: 0, actualPort: 0, startedAt: "", error: "" } : {}),
        });
      }
    }
    if (action === "start") {
      releaseStartActionIfProcessKnown(instance.id);
      const settled = await waitForStartup(instance.id);
      if (state.pendingActions.get(instance.id) === "stop") return;
      if (settled?.status === "running") {
        showFeedback(t("instance.running", { name: instance.name }), "success");
      } else if (settled?.status === "starting") showFeedback(t("instance.stillStarting", { name: instance.name }), "info");
      else if (settled?.status === "exception" || settled?.status === "unavailable") showFeedback(settled.error || t("instance.startFailed", { name: instance.name }), "error");
      else if (settled) showFeedback(t("instance.currentState", { name: instance.name, status: statusLabel(settled.status) }), "info");
      else showFeedback(t("instance.submitted", { name: instance.name }), "info");
      return;
    }
    showFeedback(t("instance.stoppedMessage", { name: instance.name }), "success");
  } catch (error) {
    startRequestPending = false;
    if (startRefreshLoop) await startRefreshLoop;
    if (action === "start") {
      if (state.pendingActions.get(instance.id) === "start") state.pendingActions.delete(instance.id);
      await refreshInstances(true, instance.id);
      if (state.pendingActions.get(instance.id) === "stop") return;
      const current = state.instances.find((item) => item.id === instance.id);
      if (current?.status === "running") {
        showFeedback(t("instance.running", { name: instance.name }), "success");
        return;
      }
    }
    showFeedback(error.message, "error");
    if (!await refreshInstances(true, instance.id)) updateInstanceSnapshot(instance);
  } finally {
    startRequestPending = false;
    if (state.pendingActions.get(instance.id) === action) state.pendingActions.delete(instance.id);
    renderInstances(state.instances);
    if (button) button.disabled = false;
  }
}

async function refreshWhileStartRequestIsPending(instanceID, isPending) {
  let refreshed = false;
  while (isPending()) {
    refreshed = await refreshInstances(true, instanceID) || refreshed;
    if (isPending()) await new Promise((resolve) => window.setTimeout(resolve, 800));
  }
  return refreshed;
}

function releaseStartActionIfProcessKnown(instanceID) {
  const instance = state.instances.find((item) => item.id === instanceID);
  const processKnown = instance?.pid > 0;
  if (!processKnown || state.pendingActions.get(instanceID) !== "start") return;
  state.pendingActions.delete(instanceID);
  renderInstances(state.instances);
}

async function waitForStartup(instanceID) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (state.pendingActions.get(instanceID) === "stop") {
      return state.instances.find((item) => item.id === instanceID) || null;
    }
    if (await refreshInstances(true, instanceID)) {
      const instance = state.instances.find((item) => item.id === instanceID);
      releaseStartActionIfProcessKnown(instanceID);
      if (state.pendingActions.get(instanceID) === "stop") return instance || null;
      if (!instance || instance.status !== "starting") return instance || null;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 800));
  }
  await refreshInstances(true, instanceID);
  return state.instances.find((item) => item.id === instanceID) || null;
}

function dismissStopConfirmation() {
  const modal = state.stopConfirmModal;
  modal?.echoModal?.close();
  modal?.echoModal?.destroy();
  if (state.stopConfirmModal === modal) state.stopConfirmModal = null;
}

function dismissLogoutConfirmation() {
  const modal = state.logoutModal;
  modal?.echoModal?.close();
  modal?.echoModal?.destroy();
  if (state.logoutModal === modal) state.logoutModal = null;
}

function dismissManagerShutdownConfirmation() {
  const modal = state.managerShutdownModal;
  modal?.echoModal?.close();
  modal?.echoModal?.destroy();
  if (state.managerShutdownModal === modal) state.managerShutdownModal = null;
}

function openManagerShutdownConfirmation(sourceButton) {
  dismissManagerShutdownConfirmation();
  const content = document.createElement("p");
  content.className = "em-delete-confirm-copy";
  content.textContent = t("instance.managerShutdownDescription");
  const cancel = makeTextAction({
    label: t("common.cancel"),
    icon: "xmark",
    color: "gray",
    onClick: dismissManagerShutdownConfirmation,
  });
  const confirm = makeTextAction({
    label: t("navigation.shutdown"),
    icon: "power",
    color: "red",
    onClick: async (_event, button) => {
      button.disabled = true;
      try {
        await api("/api/manager/shutdown", { method: "POST" });
        dismissManagerShutdownConfirmation();
        showFeedback(t("instance.managerShutdownInfo"), "info");
      } catch (error) {
        button.disabled = false;
        showFeedback(error.message, "error");
      }
    },
  });
  state.managerShutdownModal = createEchoModal({
    id: "em-manager-shutdown-modal",
    icon: "power",
    title: t("navigation.shutdown"),
    addition: t("instance.managerShutdownAddition"),
    content,
    actions: [cancel, confirm],
    className: "em-confirm-modal",
    overlayClassName: "em-editor-overlay",
  });
  $("#em-modal-root").append(state.managerShutdownModal);
  state.managerShutdownModal.echoModal.open(sourceButton);
  const overlay = state.managerShutdownModal;
  overlay.addEventListener("click", (event) => {
    if (event.target !== overlay && !event.target.closest("[data-echo-modal-close]")) return;
    window.setTimeout(() => {
      if (state.managerShutdownModal === overlay && !overlay.classList.contains("is-open")) dismissManagerShutdownConfirmation();
    }, 0);
  });
}

function openLogoutConfirmation(sourceButton) {
  dismissLogoutConfirmation();
  const content = document.createElement("p");
  content.className = "em-delete-confirm-copy";
  content.textContent = t("instance.logoutDescription");
  const cancel = makeTextAction({
    label: t("common.cancel"),
    icon: "xmark",
    color: "gray",
    onClick: dismissLogoutConfirmation,
  });
  const confirm = makeTextAction({
    label: t("instance.logoutTitle"),
    icon: "arrow.turn.up.right",
    color: "blue",
    onClick: async (_event, button) => {
      button.disabled = true;
      try {
        await api("/api/auth/logout", { method: "POST" });
        dismissLogoutConfirmation();
        window.location.assign("/login");
      } catch (error) {
        button.disabled = false;
        showFeedback(error.message, "error");
      }
    },
  });
  state.logoutModal = createEchoModal({
    id: "em-logout-confirm-modal",
    icon: "info.circle",
    title: t("instance.logoutTitle"),
    addition: t("instance.logoutAddition"),
    content,
    actions: [cancel, confirm],
    className: "em-confirm-modal",
    overlayClassName: "em-editor-overlay",
  });
  $("#em-modal-root").append(state.logoutModal);
  state.logoutModal.echoModal.open(sourceButton);
  const overlay = state.logoutModal;
  overlay.addEventListener("click", (event) => {
    if (event.target !== overlay && !event.target.closest("[data-echo-modal-close]")) return;
    window.setTimeout(() => {
      if (state.logoutModal === overlay && !overlay.classList.contains("is-open")) dismissLogoutConfirmation();
    }, 0);
  });
}

function openStopConfirmation(instance, sourceButton) {
  dismissStopConfirmation();
  const content = document.createElement("p");
  content.className = "em-delete-confirm-copy";
  content.textContent = t("instance.stopDescription", { name: instance.name });
  const cancel = makeTextAction({
    label: t("common.cancel"),
    icon: "xmark",
    color: "gray",
    onClick: dismissStopConfirmation,
  });
  const stop = makeTextAction({
    label: t("common.stop"),
    icon: "stop.fill",
    color: "red",
    onClick: () => {
      dismissStopConfirmation();
      void performAction(instance, "stop", sourceButton);
    },
  });
  state.stopConfirmModal = createEchoModal({
    id: "em-stop-instance-modal",
    icon: "exclamationmark.triangle",
    title: t("instance.stopTitle"),
    addition: t("instance.stopAddition"),
    content,
    actions: [cancel, stop],
    className: "em-confirm-modal",
    overlayClassName: "em-editor-overlay",
  });
  $("#em-modal-root").append(state.stopConfirmModal);
  state.stopConfirmModal.echoModal.open(sourceButton);
  const overlay = state.stopConfirmModal;
  overlay.addEventListener("click", (event) => {
    if (event.target !== overlay) return;
    window.setTimeout(() => {
      if (state.stopConfirmModal === overlay && !overlay.classList.contains("is-open")) dismissStopConfirmation();
    }, 0);
  });
}

function dismissDeleteConfirmation(returnToEditor = true) {
  const modal = state.deleteModal;
  modal?.echoModal?.close();
  modal?.echoModal?.destroy();
  if (state.deleteModal === modal) state.deleteModal = null;
  if (returnToEditor) state.modal?.echoModal?.open();
}

function openDeleteConfirmation(instance) {
  state.deleteModal?.echoModal?.destroy();
  const content = document.createElement("p");
  content.className = "em-delete-confirm-copy";
  content.textContent = t("instance.deleteDescription", { name: instance.name });
  const cancel = makeTextAction({
    label: t("common.cancel"),
    icon: "xmark",
    color: "gray",
    onClick: () => dismissDeleteConfirmation(true),
  });
  let remove;
  remove = makeTextAction({
    label: t("editor.delete"),
    icon: "trash",
    color: "red",
    onClick: () => deleteInstance(instance, remove),
  });
  state.deleteModal = createEchoModal({
    id: "em-delete-instance-modal",
    icon: "/static/assets/task-compass.png",
    title: t("instance.deleteTitle"),
    addition: t("instance.deleteAddition"),
    content,
    actions: [cancel, remove],
    className: "em-confirm-modal",
    overlayClassName: "em-editor-overlay",
  });
  state.modal?.echoModal?.close();
  $("#em-modal-root").append(state.deleteModal);
  state.deleteModal.echoModal.open();
  const overlay = state.deleteModal;
  loadTaskIcon(instance).then((iconURL) => {
    if (iconURL && state.deleteModal === overlay) {
      const image = overlay.querySelector(".echo-modal__mark img");
      if (image) image.src = iconURL;
    }
  });
  overlay.addEventListener("click", (event) => {
    if (event.target !== overlay) return;
    window.setTimeout(() => {
      if (state.deleteModal === overlay && !overlay.classList.contains("is-open")) dismissDeleteConfirmation(true);
    }, 0);
  });
}

async function deleteInstance(instance, button) {
  if (button) button.disabled = true;
  try {
    await api(`/api/instances/${instance.id}`, { method: "DELETE" });
    if (state.activeId === instance.id) state.activeId = "";
    state.modal?.echoModal?.destroy();
    state.modal = null;
    dismissDeleteConfirmation(false);
    showFeedback(t("instance.removed", { name: instance.name }), "success");
    await loadInstances(true);
  } catch (error) {
    showFeedback(error.message, "error");
    await loadInstances(true);
    if (button) button.disabled = false;
  }
}

function parseArguments(value) {
  return String(value || "").trim().split(/\s+/).filter((arg) => arg.length > 0);
}

function parseEnvironment(value) {
  const result = {};
  const items = String(value || "").trim().split(/[,\s]+/);
  for (const item of items) {
    if (!item.trim()) continue;
    const separator = item.indexOf("=");
    if (separator < 1) throw new Error(t("error.environmentFormat", { item }));
    const key = item.slice(0, separator).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error(t("error.environmentName", { key }));
    result[key] = item.slice(separator + 1);
  }
  return result;
}

function field(options) {
  return createEchoField(options);
}

function selectField({ label, name, options = [], value = "", hint = "", className = "" }) {
  return createEchoField({
    type: "select",
    label,
    name,
    options,
    value: String(value),
    hint,
    className,
  });
}

function deviceStatusLabel(status) {
  return ({ online: t("status.online"), offline: t("status.offline"), unknown: t("status.untested") })[status] || t("common.unknown");
}

function deviceIconName(device) {
  if (device.id === "local") {
    return "macmini.gen3.fill";
  }
  if (device.platform === "windows") return "pc";
  if (device.platform === "linux") return "server.rack";
  return "laptopcomputer";
}

function formatDeviceEndpoint(device) {
  if (!device?.address) return t("common.noAddress");
  const address = String(device.address).includes(":") ? `[${device.address}]` : device.address;
  const port = device.transport === "local" ? "" : `:${device.port || (device.transport === "winrm" ? 5986 : 22)}`;
  return `${address}${port}`;
}

function createDeviceCard(device) {
  const card = document.createElement("button");
  card.type = "button";
  card.className = "em-network-device";
  if (device.id === "local") card.classList.add("em-network-device--local");
  card.dataset.deviceId = device.id;
  card.title = device.error || t("instance.deviceTitleEdit");

  const icon = document.createElement("span");
  icon.className = "em-network-device-icon";
  const image = document.createElement("img");
  const iconName = device.icon || deviceIconName(device);
  image.className = "em-symbol-on-color";
  image.src = resolveEchoIcon(iconName);
  if (iconName === "macmini.gen3.fill") {
    image.addEventListener("error", () => {
      image.src = resolveEchoIcon("macmini.fill");
    }, { once: true });
  }
  image.alt = "";
  icon.append(image);

  const name = document.createElement("strong");
  name.textContent = device.id === "local" ? t("common.localSuffix", { name: device.name || t("common.local") }) : device.name;
  const meta = document.createElement("small");
  meta.className = "em-network-device-meta";
  const deviceStatus = state.connectingDeviceIds.has(device.id) ? t("status.connecting") : deviceStatusLabel(device.status);
  meta.textContent = `${t("common.serviceCount", { count: device.instanceCount || 0 })} · ${deviceStatus}`;
  card.append(icon, name, meta);
  card.addEventListener("click", () => {
    openDeviceEditor(device);
  });
  return card;
}

function renderDevices(devices) {
  const rail = $("#em-network-device-rail");
  if (!rail) return;
  $("#em-network-count").textContent = t("common.deviceCount", { count: devices.length });
  const signature = JSON.stringify({ devices, connecting: [...state.connectingDeviceIds].sort() });
  if (signature === state.deviceSignature) return;
  state.deviceSignature = signature;
  rail.replaceChildren(...devices.map(createDeviceCard));
  const addAction = $("#em-network-add-action");
  if (addAction) {
    const addButton = document.createElement("button");
    addButton.type = "button";
    addButton.className = "em-settings-action em-network-add-button";
    addButton.textContent = t("device.add");
    addButton.addEventListener("click", () => openDeviceEditor());
    addAction.replaceChildren(addButton);
  }
}

async function refreshDevices(silent = false) {
  try {
    const response = await api("/api/devices");
    state.devices = response.devices || [];
    const deviceNames = new Map(state.devices.map((device) => [device.id, device.name]));
    state.instances = state.instances.map((instance) => ({
      ...instance,
      deviceName: deviceNames.get(instance.deviceId || "local") || instance.deviceName,
    }));
    renderDevices(state.devices);
    renderInstances(state.instances);
    return true;
  } catch (error) {
    if (!silent) showFeedback(error.message, "error");
    return false;
  }
}

async function probeDevice(device, { announce = false } = {}) {
  if (!device?.id || device.id === "local" || state.connectingDeviceIds.has(device.id)) return false;
  state.connectingDeviceIds.add(device.id);
  state.deviceSignature = "";
  renderDevices(state.devices);
  try {
    const response = await api(`/api/devices/${device.id}/test`, { method: "POST" });
    if (response?.id) {
      state.devices = state.devices.map((item) => item.id === response.id ? response : item);
      state.deviceSignature = "";
      renderDevices(state.devices);
    }
    if (announce) showFeedback(t("instance.deviceConnected", { name: device.name }), "success");
    return true;
  } catch (error) {
    if (announce) showFeedback(error.message, "error");
    await refreshDevices(true);
    return false;
  } finally {
    state.connectingDeviceIds.delete(device.id);
    state.deviceSignature = "";
    renderDevices(state.devices);
  }
}

async function probeDevices() {
  const devices = state.devices.filter((device) => device.id !== "local" && !state.connectingDeviceIds.has(device.id));
  devices.forEach((device) => state.connectingDeviceIds.add(device.id));
  state.deviceSignature = "";
  renderDevices(state.devices);
  await Promise.all(devices.map(async (device) => {
    try {
      const response = await api(`/api/devices/${device.id}/test`, { method: "POST" });
      if (response?.id) state.devices = state.devices.map((item) => item.id === response.id ? response : item);
    } catch {
      await refreshDevices(true);
    } finally {
      state.connectingDeviceIds.delete(device.id);
      state.deviceSignature = "";
      renderDevices(state.devices);
    }
  }));
}

function deviceOptions() {
  const devices = state.devices.length ? state.devices : [{ id: "local", name: t("common.local"), platform: "unix", transport: "local" }];
  return devices.map((device) => ({
    value: device.id,
    label: device.id === "local" ? t("common.localSuffix", { name: device.name || t("common.local") }) : device.name,
  }));
}

function checkboxControl(label, checked = false) {
  const wrapper = document.createElement("label");
  wrapper.className = "em-settings-switch em-device-checkbox";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = checked;
  const copy = document.createElement("span");
  const title = document.createElement("strong");
  title.textContent = t("device.skipTLS");
  const detail = document.createElement("small");
  detail.textContent = t("device.trustedLAN");
  copy.append(title, detail);
  const track = document.createElement("span");
  track.className = "em-settings-switch-track";
  track.setAttribute("aria-hidden", "true");
  wrapper.append(copy, input, track);
  wrapper.setAttribute("aria-label", label);
  wrapper.echoControl = input;
  return wrapper;
}

function dismissDeviceDeleteConfirmation(returnToEditor = true) {
  const modal = state.deviceDeleteModal;
  modal?.echoModal?.close();
  modal?.echoModal?.destroy();
  if (state.deviceDeleteModal === modal) state.deviceDeleteModal = null;
  if (returnToEditor) state.deviceModal?.echoModal?.open();
}

function openDeviceDeleteConfirmation(device) {
  dismissDeviceDeleteConfirmation(false);
  const content = document.createElement("p");
  content.className = "em-delete-confirm-copy";
  content.textContent = t("instance.deviceDeleteDescription", { name: device.name });
  const cancel = makeTextAction({ label: t("common.cancel"), icon: "xmark", color: "gray", onClick: () => dismissDeviceDeleteConfirmation(true) });
  const remove = makeTextAction({
    label: t("instance.deviceDeleteTitle"),
    icon: "trash",
    color: "red",
    onClick: async (_event, button) => {
      button.disabled = true;
      try {
        await api(`/api/devices/${device.id}`, { method: "DELETE" });
        state.deviceModal?.echoModal?.destroy();
        state.deviceModal = null;
        dismissDeviceDeleteConfirmation(false);
        showFeedback(t("instance.deviceRemoved", { name: device.name }), "success");
        await refreshDevices(true);
      } catch (error) {
        button.disabled = false;
        showFeedback(error.message, "error");
      }
    },
  });
  state.deviceModal?.echoModal?.close();
  state.deviceDeleteModal = createEchoModal({
    id: "em-delete-device-modal",
    icon: "trash",
    title: t("instance.deviceDeleteTitle"),
    addition: t("instance.deviceDeleteAddition"),
    content,
    actions: [cancel, remove],
    className: "em-confirm-modal",
    overlayClassName: "em-editor-overlay",
  });
  $("#em-modal-root").append(state.deviceDeleteModal);
  state.deviceDeleteModal.echoModal.open();
}

function openDeviceEditor(device = null) {
  state.deviceModal?.echoModal?.destroy();
  const editing = Boolean(device);
  const localDevice = device?.id === "local";
  const values = {
    name: device?.name || "",
    address: device?.address || "",
    platform: device?.platform === "windows" ? "windows" : "unix",
    transport: device?.transport === "winrm" ? "winrm" : "ssh",
    port: String(device?.port || (device?.transport === "winrm" ? 5986 : 22)),
    username: device?.username || "",
    authType: device?.authType === "key" ? "key" : "password",
    keyPath: device?.keyPath || "",
    icon: device?.icon || "",
  };
  const controls = {};
  const content = document.createElement("div");
  content.className = "em-form-content em-device-form-content";
  const connectionFields = document.createElement("div");
  connectionFields.className = "em-form-grid";
  controls.name = field({ label: t("device.name"), name: "name", placeholder: t("device.namePlaceholder"), required: true, value: values.name });
  controls.icon = field({ label: t("device.avatarSymbol"), name: "icon", value: values.icon });
  controls.address = field({ label: t("device.address"), name: "address", placeholder: t("device.addressPlaceholder"), required: true, value: values.address });
  controls.platform = selectField({ label: t("device.platform"), name: "platform", value: values.platform, options: [{ value: "unix", label: t("device.macLinux") }, { value: "windows", label: t("device.windows") }] });
  controls.transport = selectField({ label: t("device.transport"), name: "transport", value: values.transport, options: [{ value: "ssh", label: t("device.ssh") }, { value: "winrm", label: t("device.winrm") }] });
  controls.port = field({ label: t("device.port"), name: "port", type: "number", value: values.port, attributes: { min: "1", max: "65535", inputmode: "numeric" } });
  controls.username = field({ label: t("device.username"), name: "username", value: values.username, autocomplete: "username", required: true });
  controls.authType = selectField({ label: t("device.auth"), name: "authType", value: values.authType, options: [{ value: "password", label: t("device.password") }, { value: "key", label: t("device.key") }] });
  controls.password = field({ label: t("device.password"), name: "password", type: "password", autocomplete: "new-password", hint: editing ? t("device.passwordHintEdit") : t("device.passwordHintNew") });
  controls.keyPath = field({ label: t("device.keyPath"), name: "keyPath", placeholder: t("device.keyPathPlaceholder"), value: values.keyPath, hint: t("device.keyPathHint") });
  controls.insecureTLS = checkboxControl(t("device.skipTLSLabel"), Boolean(device?.insecureTLS));
  if (localDevice) {
    connectionFields.append(controls.name, controls.address, controls.icon);
    for (const control of [controls.platform, controls.transport, controls.port, controls.username, controls.authType, controls.password, controls.keyPath, controls.insecureTLS]) control.hidden = true;
  } else connectionFields.append(controls.name, controls.address, controls.icon, controls.platform, controls.transport, controls.port, controls.username, controls.authType, controls.password, controls.keyPath, controls.insecureTLS);
  const testRow = document.createElement("div");
  testRow.className = "em-device-test-row";
  const testButton = document.createElement("button");
  testButton.type = "button";
  testButton.className = "em-settings-action em-device-test-action";
  testButton.textContent = t("device.test");
  testButton.addEventListener("click", () => {
    if (!editing) {
      showFeedback(t("device.testFirst"), "info");
      return;
    }
    void testDevice(device, testButton);
  });
  testRow.append(testButton);
  content.append(connectionFields);
  if (!localDevice) content.append(testRow);

  const cancel = makeTextAction({ label: t("common.cancel"), icon: "xmark", color: "gray", onClick: () => state.deviceModal?.echoModal?.close() });
  const save = makeTextAction({ label: editing ? t("device.save") : t("device.add"), icon: "checkmark", color: "blue", onClick: () => saveDevice() });
  const actions = editing ? [cancel, save] : [cancel, save];
  if (editing && !localDevice) {
    actions.splice(1, 0, makeTextAction({ label: t("instance.deviceDeleteTitle"), icon: "trash", color: "red", onClick: () => openDeviceDeleteConfirmation(device) }));
  }
  if (localDevice) {
    actions.splice(1, 0, makeTextAction({ label: t("instance.deviceDeleteTitle"), icon: "trash", color: "red", className: "em-device-delete-disabled", disabled: true, onClick: () => undefined }));
  }
  state.deviceModal = createEchoModal({
    id: "em-device-modal",
    icon: "network",
    title: editing ? t("device.edit") : t("device.add"),
    addition: t("device.description"),
    content,
    actions,
    className: editing ? "em-editor-modal em-editor-modal--editing em-device-modal" : "em-editor-modal em-device-modal",
    overlayClassName: "em-editor-overlay",
  });
  $("#em-modal-root").append(state.deviceModal);
  state.deviceModal.echoModal.open();

  const syncConnectionFields = () => {
    if (localDevice) return;
    const platform = controls.platform.echoField.input.value;
    const transport = controls.transport.echoField.input.value;
    const previousPort = controls.port.echoField.input.value;
    if (platform === "windows") {
      controls.transport.echoField.input.value = "winrm";
      controls.transport.echoField.input.querySelector("option[value='ssh']").disabled = true;
    } else {
      controls.transport.echoField.input.querySelector("option[value='ssh']").disabled = false;
      if (transport === "winrm") controls.transport.echoField.input.value = "ssh";
    }
    const selectedTransport = controls.transport.echoField.input.value;
    const isWinRM = selectedTransport === "winrm";
    const isKey = selectedTransport === "ssh" && controls.authType.echoField.input.value === "key";
    if (!previousPort || previousPort === "22" || previousPort === "5986") {
      controls.port.echoField.input.value = isWinRM ? "5986" : "22";
    }
    controls.authType.hidden = isWinRM;
    controls.password.hidden = isKey;
    controls.keyPath.hidden = !isKey;
    controls.insecureTLS.hidden = !isWinRM;
  };
  controls.platform.echoField.input.addEventListener("change", syncConnectionFields);
  controls.transport.echoField.input.addEventListener("change", syncConnectionFields);
  controls.authType.echoField.input.addEventListener("change", syncConnectionFields);
  syncConnectionFields();

  async function saveDevice() {
    try {
      if (localDevice) {
        save.disabled = true;
        await api(`/api/devices/${device.id}`, { method: "PUT", body: JSON.stringify({ name: controls.name.echoField.input.value, address: controls.address.echoField.input.value, icon: controls.icon.echoField.input.value.trim() }) });
        state.deviceModal.echoModal.close();
        await refreshDevices(true);
        showFeedback(t("device.saved"), "success");
        return;
      }
      const port = Number(controls.port.echoField.input.value);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(t("device.invalidPort"));
      const payload = {
        name: controls.name.echoField.input.value,
        icon: controls.icon.echoField.input.value.trim(),
        address: controls.address.echoField.input.value,
        platform: controls.platform.echoField.input.value,
        transport: controls.transport.echoField.input.value,
        port,
        username: controls.username.echoField.input.value,
        authType: controls.authType.echoField.input.value,
        password: controls.password.echoField.input.value,
        keyPath: controls.keyPath.echoField.input.value,
        insecureTLS: controls.insecureTLS.echoControl.checked,
      };
      save.disabled = true;
      await api(editing ? `/api/devices/${device.id}` : "/api/devices", { method: editing ? "PUT" : "POST", body: JSON.stringify(payload) });
      state.deviceModal.echoModal.close();
      showFeedback(editing ? t("device.saved") : t("device.added"), "success");
      await refreshDevices(true);
      await loadInstances(true);
    } catch (error) {
      showFeedback(error.message, "error");
    } finally {
      save.disabled = false;
    }
  }
}

async function testDevice(device, button) {
  if (state.connectingDeviceIds.has(device.id)) {
    showFeedback(t("instance.deviceConnecting", { name: device.name }), "info");
    return;
  }
  button.disabled = true;
  try {
    await probeDevice(device, { announce: true });
  } finally {
    button.disabled = false;
  }
}

function openInstanceEditor(instance = null) {
  state.modal?.echoModal?.destroy();
  const editing = Boolean(instance);
  const values = {
    name: instance?.name || "",
    deviceId: instance?.deviceId || "local",
    executablePath: instance?.executablePath || "",
    configuredPort: String(instance?.configuredPort || "8080"),
    arguments: (instance?.arguments || []).join(" "),
    environment: Object.entries(instance?.environment || {}).map(([key, value]) => `${key}=${value}`).join(" "),
  };
  const controls = {};

  const content = document.createElement("div");
  content.className = "em-form-content";
  const basicFields = document.createElement("div");
  basicFields.className = "em-form-grid";
  controls.name = field({ label: t("editor.displayName"), name: "name", placeholder: t("editor.serviceNamePlaceholder"), required: true, value: values.name });
  controls.type = selectField({ label: t("editor.taskType"), name: "taskType", value: instance?.taskType || "persistent", options: [{ value: "persistent", label: t("editor.persistentTask") }, { value: "oneShot", label: t("editor.oneShotTask") }] });
  controls.description = field({ label: t("editor.description"), name: "description", value: instance?.description || "" });
  controls.device = selectField({ label: t("editor.device"), name: "deviceId", value: values.deviceId, options: deviceOptions(), hint: t("editor.deviceHint") });
  controls.path = field({ label: t("editor.path"), name: "executablePath", placeholder: t("editor.pathPlaceholder"), required: true, value: values.executablePath, hint: t("editor.pathHint") });
  controls.port = field({ label: t("instance.port"), name: "configuredPort", type: "number", value: values.configuredPort, attributes: { min: "1", max: "65535", inputmode: "numeric" } });
  controls.target = field({ label: t("instance.parameters"), name: "executionTarget", value: instance?.executionTarget || "" });
  controls.args = field({ label: t("editor.arguments"), name: "arguments", value: values.arguments, hint: t("editor.argumentsHint") });
  controls.env = field({ label: t("editor.environment"), name: "environment", value: values.environment, hint: t("editor.environmentHint") });
  basicFields.append(controls.name, controls.type, controls.description, controls.device, controls.path, controls.port, controls.target);
  const syncTaskType = () => { const oneShot = controls.type.echoField.input.value === "oneShot"; controls.port.hidden = oneShot; controls.target.hidden = !oneShot; };
  controls.type.echoField.input.addEventListener("change", syncTaskType); syncTaskType();
  const advanced = document.createElement("details");
  advanced.className = "em-advanced-settings";
  advanced.innerHTML = '<summary><span></span><img class="em-symbol" alt="" aria-hidden="true"></summary>';
  $("summary img", advanced).src = resolveEchoIcon("chevron.down");
  advanced.querySelector("span").textContent = t("editor.advanced");
  const advancedFields = document.createElement("div");
  advancedFields.className = "em-form-grid em-advanced-settings-fields";
  advancedFields.append(controls.args, controls.env);
  advanced.append(advancedFields);
  content.append(basicFields, advanced);

  const cancel = makeTextAction({ label: t("common.cancel"), icon: "xmark", color: "gray", onClick: () => state.modal.echoModal.close() });
  const save = makeTextAction({ label: editing ? t("device.save") : t("navigation.addInstance"), icon: "checkmark", color: "blue", onClick: () => saveInstance() });
  const actions = editing ? [cancel] : [cancel, save];
  if (editing) {
    let deleteAction;
    deleteAction = makeTextAction({
      label: t("editor.delete"),
      icon: "trash",
      color: "red",
      className: "em-editor-delete-action",
      onClick: () => openDeleteConfirmation(instance),
    });
    actions.push(deleteAction, save);
  }

  state.modal = createEchoModal({
    id: "em-instance-modal",
    icon: "/static/assets/default-task-icon.png",
    title: editing ? t("editor.editTitle") : t("editor.addTitle"),
    addition: t("editor.addition"),
    content,
    actions,
    className: editing ? "em-editor-modal em-editor-modal--editing" : "em-editor-modal",
    overlayClassName: "em-editor-overlay",
  });
  $("#em-modal-root").append(state.modal);
  state.modal.echoModal.open();
  if (instance) {
    const editorModal = state.modal;
    const taskIcon = editorModal.querySelector(".echo-modal__mark");
    if (taskIcon) {
      taskIcon.removeAttribute("aria-hidden");
      taskIcon.classList.add("em-modal-task-icon");
      installTaskIconPicker(taskIcon, instance);
    }
    loadTaskIcon(instance).then((iconURL) => {
      if (iconURL && state.modal === editorModal) {
        const image = editorModal.querySelector(".echo-modal__mark img");
        if (image) image.src = iconURL;
      }
    });
  }
  async function saveInstance() {
    try {
      const port = Number(controls.port.echoField.input.value);
      const taskType = controls.type.echoField.input.value;
      if (taskType !== "oneShot" && (!Number.isInteger(port) || port < 1 || port > 65535)) throw new Error(t("error.invalidPort"));
      const payload = {
        name: controls.name.echoField.input.value,
        taskType,
        description: controls.description.echoField.input.value,
        executionTarget: controls.target.echoField.input.value,
        deviceId: controls.device.echoField.input.value === "local" ? "" : controls.device.echoField.input.value,
        executablePath: controls.path.echoField.input.value,
        configuredPort: taskType === "oneShot" ? 0 : port,
        arguments: parseArguments(controls.args.echoField.input.value),
        environment: parseEnvironment(controls.env.echoField.input.value),
      };
      save.disabled = true;
      await api(editing ? `/api/instances/${instance.id}` : "/api/instances", {
        method: editing ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
      state.modal.echoModal.close();
      showFeedback(editing ? t("editor.saved") : t("editor.added"), "success");
      await loadInstances(true);
    } catch (error) {
      showFeedback(error.message, "error");
    } finally {
      save.disabled = false;
    }
  }
}

function makeTextAction({ label, icon, color, className = "", disabled = false, onClick }) {
  return createEchoButton({ label, icon, color, className, disabled, ariaLabel: label, onClick });
}

const tabs = createEchoTabs({
  id: "em-mode-switch",
  className: "em-mode-switch",
  ariaLabel: t("navigation.page"),
  activeId: 0,
  items: [
    { icon: "waveform.path.ecg", iconActive: "waveform.path.ecg", ariaLabel: t("navigation.instances"), title: t("navigation.instances") },
    { icon: "bolt.fill", iconActive: "bolt.fill", ariaLabel: t("navigation.shortcuts"), title: t("navigation.shortcuts") },
    { icon: "timer", iconActive: "timer", ariaLabel: t("automation.title"), title: t("automation.title") },
    { icon: "gear", iconActive: "gear", ariaLabel: t("navigation.settings"), title: t("navigation.settings") },
  ],
  onChange: (index) => setView(index),
});
$(".em-mode-switch").replaceWith(tabs);

let shortcutItems = [];
let shortcutRuns = {};
const activeShortcutRuns = new Set();
let shortcutModal = null;
let shortcutPoll = 0;
let shortcutDrag = null;
let shortcutSuppressUntil = 0;
let automationItems = [];
let automationPoll = 0;

function shortcutGradient(color) {
  return `linear-gradient(145deg, color-mix(in oklch, ${color} 90%, white), color-mix(in oklch, ${color} 68%, black))`;
}

async function refreshShortcuts() {
  try {
    const response = await api("/api/shortcuts");
    shortcutItems = response.shortcuts || [];
    shortcutRuns = response.runs || {};
    if (!shortcutDrag) renderShortcuts();
    window.clearTimeout(shortcutPoll);
    if (Object.values(shortcutRuns).some((run) => run.status === "running")) shortcutPoll = window.setTimeout(() => void refreshShortcuts(), 1000);
    return true;
  } catch (error) { showFeedback(error.message, "error"); return false; }
}

function renderShortcuts() {
  const list = $("#em-shortcut-list");
  list.replaceChildren();
  list.classList.toggle("em-shortcut-list--empty", !shortcutItems.length);
  if (!shortcutItems.length) {
    list.append(createEmptyState(t("empty.shortcuts"), t("empty.shortcutsHint")));
    return;
  }
  for (const item of shortcutItems) {
    const card = document.createElement("article");
    card.className = "em-shortcut-card";
    card.dataset.id = item.id;
    card.style.background = shortcutGradient(item.color);
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.setAttribute("aria-label", t("shortcut.runAria", { name: item.name }));
    card.draggable = window.matchMedia("(pointer: fine)").matches;
    const icon = document.createElement("img");
    icon.className = "em-symbol-on-color";
    icon.src = resolveEchoIcon({ sfSymbol: item.icon });
    icon.alt = "";
    icon.draggable = false;
    icon.addEventListener("error", () => { icon.src = resolveEchoIcon("bolt.fill"); }, { once: true });
    const title = document.createElement("h2");
    title.textContent = item.name;
    title.title = item.name;
    const edit = makeIconButton({ icon: "ellipsis", label: t("shortcut.editing", { name: item.name }), className: "em-shortcut-edit", onClick: (event) => { event.stopPropagation(); openShortcutEditor(item); } });
    edit.draggable = false;
    edit.addEventListener("pointerdown", (event) => event.stopPropagation());
    const run = shortcutRuns[item.id];
    const status = document.createElement("span");
    status.className = "em-shortcut-status";
    status.textContent = run?.status === "running" ? t("shortcut.running", { completed: run.completed, total: run.total }) : run?.status === "failed" ? t("shortcut.failedRetry") : "";
    card.classList.toggle("em-shortcut-card--no-status", !status.textContent);
    card.setAttribute("aria-busy", String(run?.status === "running"));
    card.append(icon, edit, title, status);
    card.addEventListener("click", () => { if (Date.now() > shortcutSuppressUntil && !shortcutDrag) requestShortcutRun(item); });
    card.addEventListener("keydown", (event) => { if (event.target === card && ["Enter", " "].includes(event.key)) { event.preventDefault(); requestShortcutRun(item); } });
    card.addEventListener("dragstart", (event) => {
      if (event.target.closest("button")) { event.preventDefault(); return; }
      shortcutDrag = card; card.classList.add("is-dragging"); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", item.id);
    });
    card.addEventListener("dragend", () => void finishShortcutReorder());
    let pressTimer = 0;
    let origin = null;
    card.addEventListener("touchstart", (event) => {
      if (event.target.closest("button") || event.touches.length !== 1) return;
      const touch = event.touches[0];
      origin = { x: touch.clientX, y: touch.clientY };
      pressTimer = window.setTimeout(() => { shortcutDrag = card; card.classList.add("is-dragging"); }, 320);
    }, { passive: true });
    card.addEventListener("touchmove", (event) => {
      if (!origin) return;
      const touch = event.touches[0];
      if (!touch) return;
      if (!shortcutDrag && Math.hypot(touch.clientX - origin.x, touch.clientY - origin.y) > 8) window.clearTimeout(pressTimer);
      if (shortcutDrag === card) { event.preventDefault(); moveShortcutAtPoint(touch.clientX, touch.clientY); }
    }, { passive: false });
    const release = () => { window.clearTimeout(pressTimer); origin = null; if (shortcutDrag === card) void finishShortcutReorder(); };
    card.addEventListener("touchend", release);
    card.addEventListener("touchcancel", release);
    list.append(card);
  }
}

async function refreshAutomations() {
  try {
    const response = await api("/api/automations");
    automationItems = response.automations || [];
    renderAutomations();
    window.clearTimeout(automationPoll);
    if (state.currentView === 2) automationPoll = window.setTimeout(() => void refreshAutomations(), 10000);
    return true;
  } catch (error) { showFeedback(error.message, "error"); return false; }
}

function automationTriggerSummary(item) {
  const trigger = item.trigger;
  if (trigger.type === "event") {
    const name = state.instances.find((instance) => instance.id === trigger.instanceId)?.name || t("automation.deletedTask");
    return t(`automation.event_${trigger.event}`, { name });
  }
  if (trigger.type === "once") return t("automation.onceAt", { at: new Date(trigger.at).toLocaleString() });
  if (trigger.type === "daily") return t("automation.dailyAt", { at: trigger.at });
  const unit = t(`automation.unit_${trigger.unit}`);
  return t("automation.every", { count: trigger.every, unit });
}

function localDateTimeValue(value) {
  const date = new Date(value);
  const pad = (number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function renderAutomations() {
  const list = $("#em-automation-list");
  list.replaceChildren();
  list.classList.toggle("em-shortcut-list--empty", !automationItems.length);
  if (!automationItems.length) {
    list.append(createEmptyState(t("empty.automations"), t("empty.automationsHint")));
    return;
  }
  for (const item of automationItems) {
    const card = document.createElement("article");
    card.className = `em-shortcut-card em-automation-card ${item.enabled ? "is-enabled" : "is-disabled"}`;
    card.dataset.id = item.id;
    card.style.background = shortcutGradient(item.color);
    const icon = document.createElement("img"); icon.className = "em-symbol-on-color"; icon.src = resolveEchoIcon({ sfSymbol: item.icon }); icon.alt = "";
    const title = document.createElement("h2"); title.textContent = item.name;
    const edit = makeIconButton({ icon: "ellipsis", label: t("automation.editing", { name: item.name }), className: "em-shortcut-edit", onClick: (event) => { event.stopPropagation(); openAutomationEditor(item); } });
    const status = document.createElement("span"); status.className = "em-shortcut-status";
    const error = item.lastError ? ` · ${item.lastError}` : "";
    const scheduleState = item.nextRun ? ` · ${t("automation.nextRun", { at: new Date(item.nextRun).toLocaleString() })}` : item.lastRun ? ` · ${t("automation.lastRun", { at: new Date(item.lastRun).toLocaleString() })}` : "";
    status.textContent = `${automationTriggerSummary(item)}${scheduleState}${error}`;
    card.classList.toggle("em-shortcut-card--no-status", !status.textContent);
    card.append(icon, edit, title, status);
    card.setAttribute("role", "button"); card.tabIndex = 0;
    const toggle = async () => {
      const payload = { ...item, enabled: !item.enabled };
      try { await api(`/api/automations/${item.id}`, { method: "PUT", body: JSON.stringify(payload) }); await refreshAutomations(); }
      catch (e) { showFeedback(e.message, "error"); }
    };
    card.addEventListener("click", toggle);
    card.addEventListener("keydown", (event) => { if (event.target === card && ["Enter", " "].includes(event.key)) { event.preventDefault(); void toggle(); } });
    list.append(card);
  }
}

function openAutomationEditor(item = null) {
  const content = document.createElement("div"); content.className = "em-form-content";
  const name = field({ label: t("automation.name"), value: item?.name || "", required: true });
  const basic = document.createElement("div"); basic.className = "em-form-grid";
  const icon = field({ label: t("automation.icon"), value: item?.icon || "timer", placeholder: t("shortcut.iconPlaceholder") });
  const color = field({ label: t("shortcut.color"), value: item?.color || "#8c7cf8" });
  color.classList.add("em-shortcut-color-field");
  const swatch = document.createElement("input"); swatch.type = "color"; swatch.className = "echo-modal__color-picker"; swatch.value = item?.color || "#8c7cf8";
  swatch.addEventListener("input", () => { color.echoField.input.value = swatch.value; });
  color.echoField.input.addEventListener("input", () => { if (/^#[0-9a-f]{6}$/i.test(color.echoField.input.value)) swatch.value = color.echoField.input.value; });
  color.append(swatch); basic.append(icon, color);
  const triggerType = selectField({ label: t("automation.trigger"), value: item?.trigger.type || "once", options: ["once", "daily", "interval", "event"].map((value) => ({ value, label: t(`automation.trigger_${value}`) })) });
  const triggerFields = document.createElement("div"); triggerFields.className = "em-automation-trigger-fields";
  const actions = document.createElement("div"); actions.className = "em-shortcut-steps em-automation-actions";
  const rows = [];
  const toolbar = document.createElement("div"); toolbar.className = "em-shortcut-step-toolbar";
  const count = document.createElement("span"); count.className = "em-shortcut-step-count";
  const add = makeIconButton({ icon: "plus", label: t("shortcut.addStep"), className: "em-shortcut-step-control", onClick: () => addAction() });
  toolbar.append(count, add);
  const values = item?.trigger || { type: "once", at: new Date(Date.now() + 3600000).toISOString().slice(0, 16) };
  function buildTrigger() {
    triggerFields.replaceChildren();
    const type = triggerType.echoField.input.value;
    if (type === "once") {
      const at = field({ label: t("automation.dateTime"), value: values.type === "once" ? localDateTimeValue(values.at) : localDateTimeValue(Date.now() + 3600000) }); at.echoField.input.type = "datetime-local"; at.echoField.input.required = true; triggerFields.append(at); triggerFields._fields = { at };
    } else if (type === "daily") {
      const at = field({ label: t("automation.time"), value: values.type === "daily" ? values.at : "09:00" }); at.echoField.input.type = "time"; at.echoField.input.required = true; triggerFields.append(at); triggerFields._fields = { at };
    } else if (type === "interval") {
      const every = field({ label: t("automation.repeatEvery"), value: values.type === "interval" ? values.every : "30", type: "number" });
      every.echoField.input.required = true; every.echoField.input.min = "1"; every.echoField.input.step = "1";
      const unit = selectField({ label: t("automation.unit"), value: values.type === "interval" ? values.unit : "minutes", options: ["seconds", "minutes", "hours", "days"].map((u) => ({ value: u, label: t(`automation.unit_${u}`) })) });
      triggerFields.append(every, unit); triggerFields._fields = { every, unit };
    } else {
      const task = selectField({ label: t("automation.whenTask"), value: values.type === "event" ? values.instanceId : "", options: [{ value: "", label: t("shortcut.programPlaceholder") }, ...state.instances.map((v) => ({ value: v.id, label: v.name }))] });
      const event = selectField({ label: t("automation.when"), value: values.type === "event" ? values.event : "started", options: ["started", "stopped", "changed"].map((v) => ({ value: v, label: t(`automation.eventLabel_${v}`) })) });
      triggerFields.append(task, event); triggerFields._fields = { task, event };
    }
  }
  function addAction(value = {}) {
    const task = selectField({ label: t("automation.task"), value: value.instanceId || "", options: [{ value: "", label: t("shortcut.programPlaceholder") }, ...state.instances.map((v) => ({ value: v.id, label: `${v.name} · ${v.deviceName || t("common.local")}` }))] });
    const action = selectField({ label: t("automation.action"), value: value.action || "start", options: ["start", "stop", "toggle"].map((v) => ({ value: v, label: t(`common.${v}`) })) });
    const row = { task, action, remove: null };
    const remove = makeIconButton({ icon: "minus", label: t("common.remove"), className: "em-shortcut-step-control", onClick: () => { if (rows.length <= 1) return; rows.splice(rows.indexOf(row), 1); task.remove(); action.remove(); remove.remove(); updateRows(); } });
    row.remove = remove; rows.push(row); actions.append(task, action, remove); updateRows();
  }
  function updateRows() { count.textContent = t("shortcut.steps", { count: rows.length }); add.disabled = rows.length >= 50; rows.forEach((r) => { r.remove.disabled = rows.length <= 1; }); }
  (item?.actions || [{}]).forEach(addAction);
  triggerType.echoField.input.addEventListener("change", buildTrigger); buildTrigger();
  const enabled = document.createElement("label"); enabled.className = "em-automation-enabled";
  const enabledInput = document.createElement("input"); enabledInput.type = "checkbox"; enabledInput.checked = item?.enabled ?? true;
  const enabledText = document.createElement("span"); enabledText.textContent = t("automation.enableAutomation"); enabled.append(enabledInput, enabledText);
  const actionTitle = document.createElement("p"); actionTitle.className = "em-shortcut-step-count"; actionTitle.textContent = t("automation.actions");
  content.append(name, basic, triggerType, triggerFields, enabled, actionTitle, actions, toolbar);
  let dialog;
  const save = makeTextAction({ label: t("common.save"), icon: "checkmark", color: "blue", onClick: async () => {
    save.disabled = true;
    try {
      const fields = triggerFields._fields; const type = triggerType.echoField.input.value;
      if ((type === "once" || type === "daily") && !fields.at.echoField.input.value) throw new Error(t("automation.timeRequired"));
      const trigger = type === "once" ? { type, at: new Date(fields.at.echoField.input.value).toISOString() } : type === "daily" ? { type, at: fields.at.echoField.input.value } : type === "interval" ? { type, every: Number(fields.every.echoField.input.value), unit: fields.unit.echoField.input.value } : { type, instanceId: fields.task.echoField.input.value, event: fields.event.echoField.input.value };
      const payload = { name: name.echoField.input.value.trim(), icon: icon.echoField.input.value.trim(), color: color.echoField.input.value.trim(), enabled: enabledInput.checked, trigger, actions: rows.map((r) => ({ instanceId: r.task.echoField.input.value, action: r.action.echoField.input.value })) };
      if (!/^[a-z0-9][a-z0-9._-]{0,119}$/i.test(payload.icon)) throw new Error(t("error.shortcutIconInvalid"));
      await api(item ? `/api/automations/${item.id}` : "/api/automations", { method: item ? "PUT" : "POST", body: JSON.stringify(payload) }); dialog.echoModal.close(); await refreshAutomations(); showFeedback(t("automation.saved"), "success");
    }
    catch (error) { showFeedback(error.message, "error"); } finally { save.disabled = false; }
  } });
  const buttons = [makeTextAction({ label: t("common.cancel"), icon: "xmark", color: "gray", onClick: () => dialog.echoModal.close() })];
  if (item) buttons.push(makeTextAction({ label: t("common.delete"), icon: "trash", color: "red", onClick: () => {
    const confirmation = createEchoModal({ icon: "trash", title: t("automation.deleteTitle", { name: item.name }), addition: t("automation.deleteAddition"), className: "em-confirm-modal", actions: [
      makeTextAction({ label: t("common.cancel"), icon: "xmark", color: "gray", onClick: () => confirmation.echoModal.destroy() }),
      makeTextAction({ label: t("common.delete"), icon: "trash", color: "red", onClick: async () => { try { await api(`/api/automations/${item.id}`, { method: "DELETE" }); confirmation.echoModal.destroy(); dialog.echoModal.close(); await refreshAutomations(); } catch (error) { showFeedback(error.message, "error"); } } }),
    ] }); confirmation.classList.add("em-editor-overlay"); $("#em-modal-root").append(confirmation); confirmation.echoModal.open();
  } }));
  buttons.push(save);
  dialog = shortcutDialog({ icon: "timer", title: item ? t("automation.editTitle") : t("automation.addTitle"), addition: t("automation.addition"), content, actions: buttons, className: "em-editor-modal em-shortcut-editor-modal" });
}

function moveShortcutAtPoint(x, y) {
  if (!shortcutDrag) return;
  const list = $("#em-shortcut-list");
  const target = [...list.children].find((card) => {
    const rect = card.getBoundingClientRect();
    return card !== shortcutDrag && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  });
  if (!target) return;
  const children = [...list.children];
  list.insertBefore(shortcutDrag, children.indexOf(shortcutDrag) < children.indexOf(target) ? target.nextSibling : target);
}

async function finishShortcutReorder() {
  if (!shortcutDrag) return;
  shortcutDrag.classList.remove("is-dragging"); shortcutDrag = null;
  shortcutSuppressUntil = Date.now() + 500;
  const ids = [...$("#em-shortcut-list").children].map((card) => card.dataset.id);
  if (ids.join() === shortcutItems.map((item) => item.id).join()) return;
  try { await api("/api/shortcuts/order", { method: "PUT", body: JSON.stringify({ ids }) }); }
  catch (error) { showFeedback(error.message, "error"); }
  await refreshShortcuts();
}

$("#em-shortcut-list").addEventListener("dragover", (event) => { if (shortcutDrag) { event.preventDefault(); moveShortcutAtPoint(event.clientX, event.clientY); } });
$("#em-shortcut-list").addEventListener("drop", (event) => { if (shortcutDrag) { event.preventDefault(); void finishShortcutReorder(); } });

function shortcutDialog(options) {
  shortcutModal?.echoModal.destroy();
  shortcutModal = createEchoModal({ ...options, className: options.className || "em-editor-modal", overlayClassName: "em-editor-overlay" });
  shortcutModal.classList.add("em-editor-overlay");
  $("#em-modal-root").append(shortcutModal);
  shortcutModal.echoModal.open();
  return shortcutModal;
}

function requestShortcutRun(item) {
  if (activeShortcutRuns.has(item.id) || shortcutRuns[item.id]?.status === "running") return;
  if (!state.preferences.confirmShortcut) { void runShortcut(item); return; }
  const content = document.createElement("div");
  content.className = "em-form-content";
  const labels = { start: t("common.start"), stop: t("common.stop"), restart: t("common.restart"), toggle: t("shortcut.toggleAction"), open: t("common.openPage") };
  for (const step of item.steps) {
    const row = document.createElement("p");
    row.textContent = t("shortcut.stepSummary", {
      action: labels[step.action],
      name: state.instances.find((instance) => instance.id === step.instanceId)?.name || t("ui.deletedProgram"),
      condition: step.rule === "always" ? "" : t(step.rule === "running" ? "shortcut.runningCondition" : "shortcut.stoppedCondition"),
    });
    content.append(row);
  }
  const dialog = shortcutDialog({ icon: "bolt.fill", title: t("shortcut.runTitle", { name: item.name }), addition: t("shortcut.runAddition"), content, actions: [
    makeTextAction({ label: t("common.cancel"), icon: "xmark", color: "gray", onClick: () => dialog.echoModal.close() }),
    makeTextAction({ label: t("shortcut.run"), icon: "play.fill", color: "blue", onClick: () => { dialog.echoModal.close(); void runShortcut(item); } }),
  ] });
}

async function runShortcut(item) {
  activeShortcutRuns.add(item.id);
  try {
    await api(`/api/shortcuts/${item.id}/run`, { method: "POST" });
    shortcutRuns[item.id] = { status: "running", completed: 0, total: item.steps.length };
    renderShortcuts();
    let opened = 0;
    for (;;) {
      const response = await api("/api/shortcuts");
      shortcutItems = response.shortcuts || []; shortcutRuns = response.runs || {};
      if (!shortcutDrag) renderShortcuts();
      const result = shortcutRuns[item.id];
      if (!result) throw new Error(t("shortcut.runMissing"));
      const openPages = result.openPages || [];
      for (const { name, host, port } of openPages.slice(opened)) {
        const url = instancePageURL(host || location.hostname, port);
        const page = window.open(url, "_blank");
        if (page) page.opener = null;
        else showFeedback(t("shortcut.pageReady", { name }), "info", url);
      }
      opened = openPages.length;
      if (result.status !== "running") {
        void loadInstances(true);
        const failed = result.status === "failed";
        showFeedback(failed ? result.messages.at(-1) : t("shortcut.completed", { name: item.name }), failed ? "error" : "success");
        return;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 700));
    }
  } catch (error) {
    showFeedback(t("shortcut.statusReadFailed", { error: error.message }), "error");
    void refreshShortcuts();
  } finally {
    activeShortcutRuns.delete(item.id);
  }
}

function openShortcutEditor(item = null) {
  const content = document.createElement("div"); content.className = "em-form-content";
  const basic = document.createElement("div"); basic.className = "em-form-grid";
  const name = field({ label: t("shortcut.name"), value: item?.name || "", required: true });
  const icon = field({ label: t("shortcut.icon"), value: item?.icon || "bolt.fill", placeholder: t("shortcut.iconPlaceholder"), hint: t("shortcut.iconHint") });
  const color = field({ label: t("shortcut.color"), value: item?.color || "#a0efe3", placeholder: t("shortcut.colorPlaceholder"), hint: t("shortcut.colorHint") });
  color.classList.add("em-shortcut-color-field");
  const swatch = document.createElement("input"); swatch.type = "color"; swatch.className = "echo-modal__color-picker"; swatch.value = item?.color || "#a0efe3"; swatch.setAttribute("aria-label", t("shortcut.colorPicker"));
  swatch.addEventListener("input", () => { color.echoField.input.value = swatch.value; });
  color.echoField.input.addEventListener("input", () => { if (/^#[0-9a-f]{6}$/i.test(color.echoField.input.value)) swatch.value = color.echoField.input.value; });
  color.append(swatch); basic.append(name, icon, color);
  const steps = document.createElement("div"); steps.className = "em-shortcut-steps";
  const rows = [];
  const count = document.createElement("span"); count.className = "em-shortcut-step-count";
  const add = makeIconButton({ icon: "plus", label: t("shortcut.addStep"), className: "em-shortcut-step-control", onClick: () => { if (rows.length < 50) addStep(); } });
  const toolbar = document.createElement("div"); toolbar.className = "em-shortcut-step-toolbar";
  toolbar.append(count, add);
  function updateStepControls() {
    count.textContent = t("shortcut.steps", { count: rows.length });
    add.disabled = rows.length >= 50;
    rows.forEach((entry, index) => {
      const label = t("shortcut.removeStep", { index: index + 1 });
      entry.remove.disabled = rows.length <= 1;
      entry.remove.setAttribute("aria-label", label);
      entry.remove.setAttribute("title", label);
    });
  }
  function addStep(value = {}) {
    if (rows.length >= 50) return;
    const program = selectField({ label: t("shortcut.program"), value: value.instanceId || "", className: "em-shortcut-step-program", options: [{ value: "", label: t("shortcut.programPlaceholder") }, ...state.instances.map((instance) => ({ value: instance.id, label: `${instance.name} · ${instance.deviceName || t("common.local")}` })), ...(value.instanceId && !state.instances.some((instance) => instance.id === value.instanceId) ? [{ value: value.instanceId, label: t("shortcut.deletedProgram") }] : [])] });
    const action = selectField({ label: t("shortcut.action"), value: value.action || "start", options: [{ value: "start", label: t("common.start") }, { value: "stop", label: t("common.stop") }, { value: "toggle", label: t("common.toggle") }, { value: "restart", label: t("common.restart") }, { value: "open", label: t("common.openPage") }] });
    const rule = selectField({ label: t("shortcut.rule"), value: value.rule || "always", options: [{ value: "always", label: t("shortcut.always") }, { value: "running", label: t("shortcut.onlyRunning") }, { value: "stopped", label: t("shortcut.onlyStopped") }] });
    const entry = { program, action, rule, remove: null };
    const remove = makeIconButton({ icon: "minus", label: t("shortcut.removeStep", { index: rows.length + 1 }), className: "em-shortcut-step-control em-shortcut-step-remove", disabled: rows.length === 0, onClick: () => {
      const index = rows.indexOf(entry);
      if (index < 0 || rows.length <= 1) return;
      rows.splice(index, 1);
      program.remove(); action.remove(); rule.remove(); remove.remove();
      updateStepControls();
    } });
    entry.remove = remove;
    rows.push(entry);
    steps.append(program, action, rule, remove);
    updateStepControls();
  }
  (item?.steps || [{}]).forEach(addStep);
  const note = document.createElement("p"); note.className = "echo-field__hint"; note.textContent = t("shortcut.toggleNote");
  content.append(basic, note, steps, toolbar);
  let dialog;
  const save = makeTextAction({ label: t("common.save"), icon: "checkmark", color: "blue", onClick: async () => {
    const payload = { name: name.echoField.input.value.trim(), icon: icon.echoField.input.value.trim().replace(/\.svg$/, ""), color: color.echoField.input.value.trim(), steps: rows.map(({ program, action, rule }) => ({ instanceId: program.echoField.input.value, action: action.echoField.input.value, rule: rule.echoField.input.value })) };
    save.disabled = true;
    try {
      if (!/^[a-z0-9][a-z0-9._-]{0,119}$/i.test(payload.icon)) throw new Error(t("error.shortcutIconInvalid"));
      const response = await fetch(resolveEchoIcon({ sfSymbol: payload.icon }), { method: "HEAD" });
      if (!response.ok) throw new Error(t("error.shortcutIconNotFound"));
      await api(item ? `/api/shortcuts/${item.id}` : "/api/shortcuts", { method: item ? "PUT" : "POST", body: JSON.stringify(payload) });
      dialog.echoModal.close(); await refreshShortcuts(); showFeedback(t("shortcut.saved"), "success");
    } catch (error) { showFeedback(error.message, "error"); } finally { save.disabled = false; }
  } });
  const actions = [makeTextAction({ label: t("common.cancel"), icon: "xmark", color: "gray", onClick: () => dialog.echoModal.close() })];
  if (item) actions.push(makeTextAction({ label: t("common.delete"), icon: "trash", color: "red", onClick: () => {
    const confirmation = createEchoModal({ icon: "trash", title: t("shortcut.deleteTitle", { name: item.name }), addition: t("shortcut.deleteAddition"), className: "em-editor-modal", actions: [
      makeTextAction({ label: t("common.cancel"), color: "gray", onClick: () => confirmation.echoModal.destroy() }),
      makeTextAction({ label: t("common.delete"), color: "red", onClick: async () => { try { await api(`/api/shortcuts/${item.id}`, { method: "DELETE" }); confirmation.echoModal.destroy(); dialog.echoModal.close(); await refreshShortcuts(); } catch (error) { showFeedback(error.message, "error"); } } }),
    ] }); confirmation.classList.add("em-editor-overlay"); $("#em-modal-root").append(confirmation); confirmation.echoModal.open();
  } }));
  actions.push(save);
  dialog = shortcutDialog({ icon: item?.icon || "bolt.fill", title: item ? t("shortcut.editTitle") : t("navigation.addShortcut"), addition: t("shortcut.addition"), content, actions, className: `em-editor-modal em-shortcut-editor-modal${item ? " em-editor-modal--editing" : ""}` });
}

function applySettingsConfig() {
  document.querySelectorAll("[data-em-theme]").forEach((button) => {
    const option = SETTINGS_CONFIG.appearance.themeOptions.find(({ id }) => id === button.dataset.emTheme);
    if (option) button.textContent = t(option.key);
  });

}

function initializeSettingsPanels() {
  document.querySelectorAll(".em-settings-panel[data-settings-panel]").forEach((source) => {
    const key = source.dataset.settingsPanel;
    const header = source.querySelector(".em-settings-panel-head");
    const content = source.querySelector(".em-settings-panel-collapsible-content");
    if (!header || !content) return;
    const row = createEchoSettingRow({
      icon: SETTINGS_CONFIG.panels[key]?.icon || "slider.horizontal.3",
      title: header.querySelector(".em-settings-panel-head-copy h3")?.textContent.trim() || "",
      description: header.querySelector(".em-settings-panel-head-copy p")?.textContent.trim() || "",
      expanded: typeof state.settingsPanels[key] === "boolean" ? state.settingsPanels[key] : source.classList.contains("is-expanded"),
      content: [...content.children],
      onToggle: (expanded) => {
        state.settingsPanels[key] = expanded;
        persistSettingsPanelState();
      },
    });
    for (const className of source.classList) {
      if (className.startsWith("settings-panel-")) row.classList.add(className);
    }
    row.classList.add("em-settings-panel");
    row.dataset.settingsPanel = key;
    source.replaceWith(row);
  });
}

function setView(index) {
  state.currentView = index;
  if (index !== 2) window.clearTimeout(automationPoll);
  $("#em-task-view").hidden = index !== 0;
  $("#em-shortcut-view").hidden = index !== 1;
  $("#em-automation-view").hidden = index !== 2;
  $("#em-settings-view").hidden = index !== 3;
  $("#em-add-action").hidden = index === 3;
  const addLabel = index === 1 ? t("navigation.addShortcut") : index === 2 ? t("automation.addTitle") : t("navigation.addInstance");
  $(".em-floating-actions--left").setAttribute("aria-label", addLabel);
  const inTaskView = index !== 3;
  $("#em-refresh-container").hidden = false;
  const refreshLabel = index === 1 ? t("navigation.refreshShortcuts") : index === 2 ? t("automation.refresh") : inTaskView ? t("navigation.refreshTasks") : t("navigation.shutdown");
  $("#em-refresh-container").setAttribute("aria-label", refreshLabel);
  refreshButton.setAttribute("aria-label", refreshLabel);
  refreshButton.title = refreshLabel;
  refreshButton.hidden = !inTaskView;
  shutdownButton.hidden = index !== 3;
  if (index === 1) void refreshShortcuts();
  if (index === 2) void refreshAutomations();
  if (index === 3) {
    void refreshDevices(true).then((loaded) => loaded && state.currentView === 2 ? probeDevices() : undefined);
  }
}

function setTheme(preference) {
  const themeOptions = SETTINGS_CONFIG.appearance.themeOptions.map((option) => option.id);
  state.theme = themeOptions.includes(preference) ? preference : SETTINGS_CONFIG.defaults.theme;
  const resolved = state.theme === "system" ? (systemTheme.matches ? "dark" : "light") : state.theme;
  document.documentElement.dataset.theme = resolved;
  $("meta[name='theme-color']")?.setAttribute("content", SETTINGS_CONFIG.appearance.themeColors[resolved]);
  document.querySelectorAll("[data-em-theme]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.emTheme === state.theme));
  });
  try { localStorage.setItem(SETTINGS_CONFIG.storageKeys.theme, state.theme); } catch {}
}

function setAccentColor(value, { persist = true } = {}) {
  if (!/^#[0-9a-f]{6}$/i.test(value)) return;
  state.accentColor = value.toLowerCase();
  const root = document.documentElement;
  root.style.setProperty("--em-accent", state.accentColor);
  root.style.setProperty("--echo-color-accent", state.accentColor);
  root.style.setProperty("--echo-color-accent-hover", `color-mix(in srgb, ${state.accentColor} 84%, black)`);
  root.style.setProperty("--echo-color-accent-soft", `color-mix(in srgb, ${state.accentColor} 18%, var(--em-canvas))`);
  const picker = $("#em-accent-picker");
  if (picker) picker.value = state.accentColor;
  const description = $("#em-accent-description");
  if (description) description.textContent = state.accentColor === DEFAULT_ACCENT_COLOR
    ? t("settings.systemAccentDescription")
    : t("settings.customAccentDescription");
  try { localStorage.setItem(ACCENT_PREFERENCE_KEY, state.accentColor); } catch {}
  if (!persist) return;
  window.clearTimeout(accentPersistTimer);
  accentPersistTimer = window.setTimeout(() => {
    void api("/api/settings", { method: "PUT", body: JSON.stringify({ accentColor: state.accentColor }) })
      .catch((error) => showFeedback(t("settings.accentSaveFailed", { error: error.message }), "error"));
  }, 300);
}

function updateRangeProgress(input) {
  if (!input || input.type !== "range") return;
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const value = Math.min(max, Math.max(min, Number(input.value) || min));
  const progress = max > min ? ((value - min) / (max - min)) * 100 : 100;
  input.style.setProperty("--range-progress", `${progress}%`);
}

function setStartTimeoutSeconds(value) {
  const min = START_TIMEOUT_RANGE.minSeconds;
  const max = START_TIMEOUT_RANGE.maxSeconds;
  const seconds = Math.min(max, Math.max(min, Math.round(Number(value) || DEFAULT_START_TIMEOUT_SECONDS)));
  state.startTimeoutSeconds = seconds;
  const input = $("#em-start-timeout");
  if (input) {
    input.value = String(seconds);
    updateRangeProgress(input);
  }
  const output = $("#em-start-timeout-value");
  if (output) output.value = t("common.seconds", { value: seconds });
}

async function persistStartTimeoutSeconds() {
  const input = $("#em-start-timeout");
  if (input) input.disabled = true;
  const value = state.startTimeoutSeconds;
  try {
    await api("/api/settings", { method: "PUT", body: JSON.stringify({ startTimeoutSeconds: value }) });
    state.savedStartTimeoutSeconds = value;
  } catch (error) {
    setStartTimeoutSeconds(state.savedStartTimeoutSeconds);
    showFeedback(t("settings.timeoutSaveFailed", { error: error.message }), "error");
  } finally {
    if (input) input.disabled = false;
  }
}

function initStartTimeoutSetting() {
  const input = $("#em-start-timeout");
  if (!input) return;
  input.min = String(START_TIMEOUT_RANGE.minSeconds);
  input.max = String(START_TIMEOUT_RANGE.maxSeconds);
  setStartTimeoutSeconds(state.startTimeoutSeconds);
  input.addEventListener("input", (event) => setStartTimeoutSeconds(event.currentTarget.value));
  input.addEventListener("change", () => { void persistStartTimeoutSeconds(); });
}

async function loadPersistentAccentColor() {
  try {
    const response = await api("/api/settings");
    if (response.initialized) {
      setAccentColor(response.settings?.accentColor || DEFAULT_ACCENT_COLOR, { persist: false });
      const seconds = Number(response.settings?.startTimeoutSeconds) || DEFAULT_START_TIMEOUT_SECONDS;
      state.savedStartTimeoutSeconds = seconds;
      setStartTimeoutSeconds(seconds);
      state.preferences.confirmShortcut = response.settings?.confirmShortcut !== false;
      $("#em-confirm-shortcut").checked = state.preferences.confirmShortcut;
      persistManagerPreferences();
      return;
    }
    await api("/api/settings", { method: "PUT", body: JSON.stringify({
      accentColor: state.accentColor,
      confirmShortcut: state.preferences.confirmShortcut,
      startTimeoutSeconds: state.startTimeoutSeconds,
    }) });
  } catch (error) {
    showFeedback(t("settings.loadAccentFailed", { error: error.message }), "error");
  }
}

function initTheme() {
  let preference = SETTINGS_CONFIG.defaults.theme;
  try {
    const saved = localStorage.getItem(SETTINGS_CONFIG.storageKeys.theme);
    if (SETTINGS_CONFIG.appearance.themeOptions.some((option) => option.id === saved)) preference = saved;
  } catch {}
  setTheme(preference);
  setAccentColor(state.accentColor, { persist: false });
  systemTheme.addEventListener("change", () => {
    if (state.theme === "system") setTheme("system");
  });
  document.querySelectorAll("[data-em-theme]").forEach((button) => {
    button.addEventListener("click", () => setTheme(button.dataset.emTheme));
  });
  $("#em-accent-picker").addEventListener("input", (event) => setAccentColor(event.currentTarget.value));
}

function persistManagerPreferences() {
  try { localStorage.setItem(MANAGER_PREFERENCES_KEY, JSON.stringify(state.preferences)); } catch {}
}

function initManagerPreferences() {
  const confirmShortcut = $("#em-confirm-shortcut");
  confirmShortcut.checked = state.preferences.confirmShortcut;
  confirmShortcut.addEventListener("change", async () => {
    const previous = state.preferences.confirmShortcut;
    state.preferences.confirmShortcut = confirmShortcut.checked;
    persistManagerPreferences();
    confirmShortcut.disabled = true;
    try { await api("/api/settings", { method: "PUT", body: JSON.stringify({ confirmShortcut: state.preferences.confirmShortcut }) }); }
    catch (error) { state.preferences.confirmShortcut = previous; confirmShortcut.checked = previous; persistManagerPreferences(); showFeedback(error.message, "error"); }
    finally { confirmShortcut.disabled = false; }
  });
  const confirmStop = $("#em-confirm-stop");
  confirmStop.checked = state.preferences.confirmStop;

  confirmStop.addEventListener("change", (event) => {
    state.preferences.confirmStop = event.currentTarget.checked;
    persistManagerPreferences();
  });
}

$("#em-add-action").append(makeIconButton({
  icon: "plus", label: t("common.add"), color: "yellow", className: "em-float-action em-float-action--add", onClick: () => state.currentView === 1 ? openShortcutEditor() : state.currentView === 2 ? openAutomationEditor() : openInstanceEditor(),
}));

const refreshButton = makeIconButton({
  icon: "arrow.clockwise",
  label: t("navigation.refreshTasks"),
  className: "em-float-action em-float-action--refresh",
  onClick: async (event) => {
    const button = event.currentTarget;
    if (state.refreshing) return;
    state.refreshing = true;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    try {
      if (state.currentView === 1) {
        await refreshShortcuts();
        showFeedback(t("shortcut.refreshed"), "success");
        return;
      }
      if (state.currentView === 2) { await refreshAutomations(); showFeedback(t("automation.refreshed"), "success"); return; }
      const refreshed = await refreshInstances(false);
      if (refreshed) showFeedback(t("settings.updated"), "success");
    } finally {
      state.refreshing = false;
      button.disabled = false;
      button.removeAttribute("aria-busy");
    }
  },
});
const shutdownButton = makeIconButton({
  icon: "power",
  label: t("navigation.shutdown"),
  color: "red",
  className: "em-float-action em-float-action--shutdown",
  onClick: (event) => openManagerShutdownConfirmation(event.currentTarget),
});
shutdownButton.hidden = true;
$("#em-refresh-action").append(refreshButton, shutdownButton);

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (state.cropModal?.classList.contains("is-open")) {
    event.preventDefault();
    event.stopImmediatePropagation();
    state.cropCleanup?.();
    return;
  }
  if (state.deleteModal?.classList.contains("is-open")) {
    event.preventDefault();
    event.stopImmediatePropagation();
    dismissDeleteConfirmation(true);
    return;
  }
  if (state.stopConfirmModal?.classList.contains("is-open")) {
    event.preventDefault();
    event.stopImmediatePropagation();
    dismissStopConfirmation();
    return;
  }
  if (state.logoutModal?.classList.contains("is-open")) {
    event.preventDefault();
    event.stopImmediatePropagation();
    dismissLogoutConfirmation();
    return;
  }
  if (state.managerShutdownModal?.classList.contains("is-open")) {
    event.preventDefault();
    event.stopImmediatePropagation();
    dismissManagerShutdownConfirmation();
    return;
  }
  state.modal?.echoModal?.close();
}, true);

const preventGestureZoom = (event) => event.preventDefault();
document.addEventListener("gesturestart", preventGestureZoom, { passive: false });
document.addEventListener("gesturechange", preventGestureZoom, { passive: false });
document.addEventListener("touchmove", (event) => {
  if (event.touches?.length > 1) event.preventDefault();
}, { passive: false });

applySettingsConfig();
initializeSettingsPanels();
initTheme();
void loadPersistentAccentColor();
initManagerPreferences();
initStartTimeoutSetting();
$("#em-logout-button").addEventListener("click", (event) => openLogoutConfirmation(event.currentTarget));
api("/api/auth/session").then((user) => { state.currentUser = user.username; $("#em-current-user").textContent = user.username; }).catch(() => {});
void refreshDevices(true);
void loadInstances();
void refreshShortcuts();
void refreshAutomations();
