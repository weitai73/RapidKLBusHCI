/*
 * Rapid KL Service Control — HCI prototype.
 * All operations, users and route records below are fictional demo data.
 * Demo sign-in is intentionally client-side and is NOT production authentication.
 * No password is persisted and no requests are sent to Rapid KL.
 */
"use strict";

(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const escapeHTML = (value) => String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const STORAGE_KEY = "rapidkl-service-control-v1";
  const SESSION_KEY = "rapidkl-demo-session-v1";
  const SCENARIO_TIME = 12 * 60 + 20;
  const DEMO_PASSWORD = "RapidDemo2026!";

  const driverParam = new URLSearchParams(location.search).get("driver");
  const example = ["available", "unavailable"].includes(driverParam) ? driverParam : null;

  const routes = {
    D01: {
      name: "Sunway University", direction: "USJ 7", stop: "Sunway Terminal", target: 10,
      buses: [
        {id:"RK102", planned:720, time:720, observed:true},
        {id:"RK118", planned:730, time:725, observed:true},
        {id:"RK136", planned:740, time:755, observed:false}
      ],
      title:"Long service gap forecast", reason:"Vehicle fault",
      reported: "12:18", action: "replacement", earlyDeparture: true,
      standby: {
        vehicle: {id: "RK201", detail: "Roadworthy · Bay B2", available: true},
        driver: example === "unavailable"
          ? {id: "DR07", detail: "Assigned to another route", available: false}
          : {id: "DR07", detail: "On duty · Cleared for D01", available: true},
        departure: SCENARIO_TIME
      }
    },
    D02: {
      name:"KLCC", direction:"Mid Valley", stop:"KL Terminal", target:15,
      buses:[
        {id:"RK207", planned:710, time:710, observed:true},
        {id:"RK214", planned:725, time:725, observed:true},
        {id:"RK228", planned:740, time:740, observed:false}
      ],
      title:"No major service gap", reason:"Service following the intended interval",
      description:"The confirmed and forecast intervals match this route's 15-minute target.",
      reported:"12:19", action:"none", earlyDeparture:false
    },
    D03: {
      name:"Penang", direction:"Sabah", stop:"Malaysia Terminal", target:12,
      buses:[
        {id:"RK301", planned:698, time:698, observed:true},
        {id:"RK312", planned:710, time:710, observed:true},
        {id:"RK329", planned:722, time:745, observed:false}
      ],
      title:"Extended service gap", reason:"Inbound bus delayed by traffic",
      reported:"12:17", action:"adjustment", earlyDeparture:false
    }
  };

  function newRouteState() {
    return {
      request: "none",
      acknowledged: false,
      requestNote: "",
      supervisorNote: "",
      earlyNote: "",
      legacyNote: "",
      verified: false
    };
  }

  const freshState = () => ({
    version: 2,
    routeStates: Object.fromEntries(Object.keys(routes).map(id => [id, newRouteState()])),
    activities: [], notices: {}, enquiries: []
  });

  // Drafts are private to this tab and never become part of the case history on their own.
  const incidentDrafts = new Map();
  const noticeDrafts = new Map();

  let state = freshState();
  let session = null;
  let selectedRoute = "D01";
  let activeIncident = null;
  let afterLogin = null;
  let requiredLoginRole = null;
  let toastTimeout;
  let memoryOnly = false;

  const noteText = value => typeof value === "string" ? value.slice(0, 500) : "";

  function restoreRoute(saved, version) {
    const route = newRouteState();
    if (["pending", "approved", "declined", "completed"].includes(saved.request)) {
      route.request = saved.request;
    }
    route.acknowledged = saved.acknowledged === true;
    route.verified = version === 2 && saved.verified === true;
    if (version === 1) {
      // The old dashboard shared a single note between two alerts. Keep ambiguous text unassigned.
      const previous = noteText(saved.note);
      if (route.acknowledged && route.request !== "none") route.legacyNote = previous;
      else if (route.acknowledged) route.earlyNote = previous;
      else if (route.request === "pending") route.requestNote = previous;
      else route.supervisorNote = previous;
    } else {
      for (const key of ["requestNote", "supervisorNote", "earlyNote", "legacyNote"]) {
        route[key] = noteText(saved[key]);
      }
    }
    return route;
  }

  function restoreState(saved) {
    const restored = freshState();
    if (![1, 2].includes(saved?.version)) return restored;
    for (const id of Object.keys(routes)) {
      const entry = saved.routeStates?.[id];
      if (entry) restored.routeStates[id] = restoreRoute(entry, saved.version);
      const notice = saved.notices?.[id];
      if (typeof notice?.message === "string") {
        restored.notices[id] = {
          message: notice.message.slice(0, 500),
          advice: noteText(notice.advice).slice(0, 240),
          source: typeof notice.source === "string" ? notice.source : null
        };
      }
    }
    if (Array.isArray(saved.activities)) {
      restored.activities = saved.activities.filter(item =>
        typeof item?.title === "string" && typeof item.detail === "string"
      ).slice(0, 30);
    }
    if (Array.isArray(saved.enquiries)) {
      restored.enquiries = saved.enquiries.filter(item => typeof item?.ticket === "string").slice(-50);
    }
    return restored;
  }

  // Quick-start examples are memory-only. The main dashboard keeps its own saved work and login.
  if (example) {
    session = makeSession("supervisor");
    const response = state.routeStates.D01;
    response.request = "pending";
    response.requestNote = "Please cover the 12:20 outbound trip to USJ 7.";
    state.activities.push({
      time: "12:19", title: "Replacement requested", detail: "D01-136 · Awaiting supervisor review"
    });
  } else {
    try {
      state = restoreState(JSON.parse(localStorage.getItem(STORAGE_KEY)));
    } catch (_) { /* Start fresh if the saved record is unreadable. */ }
    try {
      const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY));
      if (["controller", "supervisor"].includes(saved?.role)) session = makeSession(saved.role);
    } catch (_) { /* Login remains available in memory. */ }
  }

  function makeSession(role) {
    return {role,name:role === "supervisor" ? "Demo supervisor" : "Demo controller",email:`${role}@rapidkl.demo`};
  }

  function persist() {
    if (example) return;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
    catch (_) { memoryOnly = true; }
  }

  function notify(message) {
    clearTimeout(toastTimeout);
    $("#toast").textContent = message + (memoryOnly ? " Changes are available for this session only." : "");
    $("#toast").hidden = false;
    toastTimeout = setTimeout(() => { $("#toast").hidden = true; }, 5500);
  }

  function formatTime(minutes) {
    if (minutes == null) return "Not confirmed";
    return `${String(Math.floor(minutes / 60)).padStart(2,"0")}:${String(minutes % 60).padStart(2,"0")}`;
  }

  function currentBuses(id) {
    const buses = routes[id].buses.map(bus => ({...bus}));
    if (state.routeStates[id].request === "completed") {
      // Only a separate, explicit confirmation changes the forecast into an observed departure.
      const standby = routes[id].standby;
      buses[2] = {...buses[2], id: standby?.vehicle.id || buses[2].id,
        time: standby?.departure ?? SCENARIO_TIME, observed: true};
    }
    return buses;
  }

  function workflow(id) {
    const route = routes[id];
    const status = state.routeStates[id].request;
    const owner = status === "completed" ? "Completed"
      : status === "pending" ? "Depot supervisor" : "Terminal controller";
    let reviewHint = "The depot supervisor will review this request and record a decision.";
    if (session?.role === "supervisor") {
      if (!route.standby) reviewHint = "Review the proposed dispatch adjustment.";
      else if (!resourcesAvailable(route.standby)) reviewHint = "Check the unavailable resource and explain the decision to the controller.";
      else reviewHint = "Verify the bus and driver, or give a reason to decline.";
    }
    const stages = {
      none:      {index: 0, label: "Action required", next: "Review the driver report and request assistance."},
      pending:   {index: 2, label: "Awaiting supervisor review", next: reviewHint},
      declined:  {index: 1, label: "Request declined", next: "The terminal controller can review the reason and revise the request."},
      approved:  {index: 3, label: "Approved · awaiting departure", next: "The terminal controller confirms departure once the bus leaves."},
      completed: {index: 4, label: "Departure confirmed", next: "Review the passenger notice and monitor the next interval."}
    };
    return {...stages[status], owner};
  }

  function routeAlerts(id) {
    const route = routes[id];
    const response = state.routeStates[id];
    const alerts = [];
    if (route.action !== "none" && response.request !== "completed") {
      const flow = workflow(id);
      const bus = route.buses[2];
      alerts.push({
        kind: "gap", title: route.title,
        description: `${id} · ${bus.id} · Estimated ${formatTime(bus.time)}`,
        state: `${flow.label} · ${flow.owner}`
      });
    }
    if (route.earlyDeparture && !response.acknowledged) {
      alerts.push({
        kind: "early", title: "Early departure recorded",
        description: `${id} · RK118 left 5 minutes early`,
        state: "Review and acknowledge · Terminal controller"
      });
    }
    return alerts;
  }

  function renderMetrics() {
    const route = routes[selectedRoute];
    const buses = currentBuses(selectedRoute);
    const departed = buses.filter(bus => bus.observed && bus.time <= SCENARIO_TIME);
    const lastTime = Math.max(...departed.map(bus => bus.time));
    const next = buses.find(bus => !bus.observed);
    const interval = buses[2].time - buses[1].time;
    const metrics = [
      {icon:"clock",label:"Target interval",value:route.target,unit:"min",hint:"For this route & direction"},
      {icon:"bus",label:"Since last departure",value:SCENARIO_TIME-lastTime,unit:"min",hint:`Last confirmed at ${formatTime(lastTime)}`,warning:SCENARIO_TIME-lastTime>route.target},
      {icon:"clock",label:"Next departure",value:next ? formatTime(next.time) : "—",unit:"",hint:next ? `Estimated · ${interval}-minute interval` : "No further estimate in this scenario",warning:!!next && interval>route.target*1.5},
      {icon:"alert",label:"Open service alerts",value:routeAlerts(selectedRoute).length,unit:"",hint:routeAlerts(selectedRoute).length ? "Review the prioritised queue" : "No open alerts in this scenario",warning:routeAlerts(selectedRoute).length>0}
    ];
    $("#metrics").innerHTML = metrics.map(m => `<div class="metric"><div class="metric-top">${icon(m.icon)}${m.label}</div><div class="metric-value">${m.value}<span>${m.unit}</span></div><div class="metric-hint${m.warning ? " warning" : ""}">${m.hint}</div></div>`).join("");
  }

  function renderIntervals() {
    const route = routes[selectedRoute];
    const buses = currentBuses(selectedRoute);
    const gaps = [buses[1].time-buses[0].time,buses[2].time-buses[1].time];
    const max = Math.ceil(Math.max(...gaps,route.target*2)/5)*5;
    const targetPosition = route.target/max*100;
    $("#interval-chart").innerHTML = gaps.map((gap,index) => `<div class="interval-row"><div class="interval-row-head"><span>${buses[index].id} → ${buses[index+1].id}</span><strong>${gap} min<small>${buses[index+1].observed ? "confirmed" : "forecast"}</small></strong></div><div class="interval-track"><div class="interval-bar${buses[index+1].observed ? "" : " forecast"}" style="width:${gap/max*100}%"></div><span class="interval-target" style="left:${targetPosition}%" aria-hidden="true"></span></div></div>`).join("") + `<div class="chart-scale"><span>0 min</span><span>${max/2} min</span><span>${max} min</span></div>`;
    $("#interval-chart").setAttribute("aria-label",`At ${route.stop}, ${route.direction}: target ${route.target} minutes. First interval ${gaps[0]} minutes confirmed. Second interval ${gaps[1]} minutes ${buses[2].observed ? "confirmed" : "forecast"}.`);
    const completed = state.routeStates[selectedRoute].request === "completed";
    $("#interval-insight p").textContent = completed
      ? `Departure confirmed at ${formatTime(buses[2].time)}. The interval was ${gaps[1]} minutes against a target of ${route.target} minutes.`
      : gaps[1]>route.target*1.5
        ? `The next interval is forecast to be ${gaps[1]} minutes, compared with a ${route.target}-minute target. Open the alert to review the cause and next action.`
        : `The confirmed and forecast intervals match the ${route.target}-minute target. Continue monitoring for changes.`;
  }

  function renderAlerts() {
    const alerts = routeAlerts(selectedRoute);
    $("#alert-count").textContent = alerts.length;
    $("#alerts-list").innerHTML = alerts.length ? alerts.map(alert => `<article class="alert-item"><span class="alert-icon">${icon(alert.kind === "gap" ? "alert" : "clock")}</span><div><h4>${alert.title}</h4><p>${alert.description}</p><small>${alert.state}</small></div><button type="button" class="alert-review" data-review="${alert.kind}" aria-label="Review ${alert.title.toLowerCase()}">Review</button></article>`).join("") : `<div class="empty-alert">${icon("check")}<p>No open alerts for this route. Any recorded departures remain visible on the board.</p></div>`;
  }

  function renderDepartures() {
    const route = routes[selectedRoute];
    const buses = currentBuses(selectedRoute);
    const completed = state.routeStates[selectedRoute].request === "completed";
    $("#departures-body").innerHTML = buses.map((bus,index) => {
      const early = bus.observed && bus.time<bus.planned;
      const late = !bus.observed && bus.time>bus.planned;
      const status = early ? "Early departure" : late ? "Delayed" : bus.observed ? "Departed" : "On schedule";
      const hasCase = late || (completed && index === 2);
      const incident = early ? "early" : hasCase ? "gap" : "trip";
      return `<tr><td>${bus.id}<small>${selectedRoute} · ${index===2 && completed && route.action==="replacement" ? "Replacement" : "Trip "+(index+1)}</small></td><td>${formatTime(bus.planned)}</td><td>${formatTime(bus.time)}<small>${bus.observed ? "Confirmed" : "Estimated"}</small></td><td><span class="status-pill${early||late ? " warning" : ""}">${status}</span></td><td><button class="table-review" type="button" data-trip="${index}" data-kind="${incident}" aria-label="View ${bus.id} trip details">View</button></td></tr>`;
    }).join("");
  }

  function renderActivities(selected) {
    const initial = [
      {time:"12:18",title:"Driver report received",detail:"D01 · RK136 · Vehicle fault"},
      {time:"12:17",title:"Late inbound vehicle reported",detail:"D03 · Depot readiness review needed"},
      {time:"12:05",title:"Early departure recorded",detail:"D01 · RK118 · 5 minutes early"}
    ];
    const records = [...state.activities, ...initial];
    const count = selected ? Math.max(3, records.indexOf(selected) + 1) : 3;
    $("#activity-list").innerHTML = records.slice(0, count).map(item =>
      `<li${item === selected ? ' id="recorded-decision" tabindex="-1"' : ""}>
        <time>${escapeHTML(item.time || "12:20")} · DEMO${item.actor ? " · " + escapeHTML(item.actor) : ""}</time>
        <strong>${escapeHTML(item.title)}</strong><p>${escapeHTML(item.detail)}</p>
      </li>`).join("");
  }

  function recordedDecision(reference) {
    return state.activities.find(item => item.decisionFor === reference);
  }

  // The board owns these fields. Free text can only add passenger guidance.
  function serviceDetails(id) {
    const route = routes[id];
    const bus = currentBuses(id)[2];
    const routeName = `${id} · ${route.stop} to ${route.direction}`;
    const time = formatTime(bus.time);
    const source = [id, bus.id, time, bus.observed ? "confirmed" : "estimated"].join("/");
    let timing;
    if (bus.observed) {
      timing = `${route.standby ? "Replacement bus " : "Bus "}${bus.id} departed at ${time} MYT.`;
    } else {
      const service = route.action === "none"
        ? `Buses are running at the planned ${route.target}-minute interval.`
        : "A longer interval between buses is expected.";
      timing = `${service} The next departure is estimated at ${time} MYT. This may change.`;
    }
    return {routeName, timing, source};
  }

  function passengerMessage(details, advice) {
    return `${details.routeName} — ${details.timing} ${advice.trim()}`.trim();
  }

  function noticeReview(id) {
    const details = serviceDetails(id);
    const saved = state.notices[id];
    const draft = noticeDrafts.get(id);
    const oldDraft = draft && draft.source !== details.source ? draft.message : draft?.previous;
    const oldSaved = saved && saved.source !== details.source ? saved.message : "";
    const previous = oldDraft || oldSaved;
    return {details, saved, draft, previous};
  }

  function updateCaseNotice() {
    const button = $("#incident-content .case-notice");
    if (!button) return;
    const {draft, saved, previous} = noticeReview(selectedRoute);
    button.classList.toggle("notice-outdated", Boolean(previous));
    button.textContent = previous ? "Review outdated notice"
      : draft ? "Resume passenger notice"
      : saved ? "View saved notice preview"
      : "Prepare a passenger notice";
  }

  function renderNotice() {
    const {details, saved, previous} = noticeReview(selectedRoute);
    const heading = $("#passenger-notice-heading");
    const body = $("#passenger-notice-text");
    const time = $("#passenger-notice-time");
    heading.closest("section").classList.toggle("notice-outdated", Boolean(previous));
    $("#review-notice").hidden = !previous;
    if (previous) {
      heading.textContent = selectedRoute + " · Passenger update needs review";
      body.textContent = details.timing;
      time.textContent = "The previous wording is out of date. Compare it with the latest information.";
      return;
    }
    heading.textContent = saved ? selectedRoute + " · Service update preview" : "Keep everyone in the loop.";
    body.textContent = saved ? passengerMessage(details, saved.advice)
      : "No service notice has been prepared. Staff can create an update from the dashboard.";
    time.textContent = saved ? "Saved at 12:20 MYT in the demo. No message was sent."
      : "Demo notices appear here only. Nothing is sent to passengers.";
  }

  function render() {
    $("#stop-context").innerHTML = `${routes[selectedRoute].stop}<small>Illustrative routes and times</small>`;
    renderMetrics(); renderIntervals(); renderAlerts(); renderDepartures(); renderActivities(); renderNotice();
    $("#login-button span").textContent = session ? (session.role === "supervisor" ? "Supervisor" : "Controller") : "Staff login";
    $("#login-button").setAttribute("aria-label",session ? `Open ${session.role} demo account` : "Open staff login");
  }

  function log(title, detail, decisionFor) {
    const actor = session?.role === "supervisor" ? "Depot supervisor" : "Terminal controller";
    state.activities.unshift({time: formatTime(SCENARIO_TIME), title, detail, decisionFor, actor});
    state.activities = state.activities.slice(0,30);
    persist(); render();
  }

  function syncModalLock() { document.body.classList.toggle("modal-open",!!$("dialog[open]")); }
  function closeDialog(dialog) { dialog.close(); syncModalLock(); }
  function openDialog(dialog) {
    // Native modal stacking preserves the incident when login or the notice editor closes.
    if (!dialog.open) dialog.showModal();
    syncModalLock();
  }

  function requireLogin(callback,role) {
    if (session && (!role || session.role===role)) { callback(); return; }
    afterLogin = callback;
    requiredLoginRole = role || null;
    $("#login-form").reset();
    if (role) $(`#login-form input[value="${role}"]`).checked = true;
    $("#login-error").hidden = true;
    $("#login-password").type = "password";
    $("#toggle-password").setAttribute("aria-pressed","false");
    $("#toggle-password").setAttribute("aria-label","Show password");
    openDialog($("#login-dialog"));
  }

  function openLogin(role) {
    afterLogin = null;
    requireLogin(() => notify(`Signed in as ${session.name.toLowerCase()}.`),role || null);
  }

  function openIncident(kind, tripIndex) {
    activeIncident = {routeId: selectedRoute, kind, tripIndex};
    showIncident();
  }

  function showIncident() {
    const dialog = $("#incident-dialog");
    const {routeId, kind, tripIndex} = activeIncident;
    const route = routes[routeId];
    const response = state.routeStates[routeId];
    const content = $("#incident-content");
    dialog.classList.toggle("case-dialog", kind !== "trip");
    if (kind === "trip") {
      const bus = currentBuses(routeId)[tripIndex];
      const label = bus.observed ? "Confirmed departure" : "Current estimate";
      content.innerHTML = `
        <div class="eyebrow">${routeId} · ${route.direction}</div>
        <h2 id="incident-title">${bus.id} trip details</h2>
        <p>Trip information for ${route.stop}. All times below are illustrative.</p>
        <dl class="incident-facts">
          <div><dt>Planned departure</dt><dd>${formatTime(bus.planned)}</dd></div>
          <div><dt>${label}</dt><dd>${formatTime(bus.time)}</dd></div>
          <div><dt>Information type</dt><dd>${bus.observed ? "Observed in the demo" : "Forecast, not confirmed"}</dd></div>
        </dl>
        <button class="button button-outline" type="button" data-close>Close trip details</button>`;
    } else {
      const trip = route.buses[kind === "early" ? 1 : 2];
      const reference = `${routeId}-${trip.id.replace(/^RK/, "")}`;
      const draft = incidentDrafts.get(reference) || {note: "", vehicle: false, driver: false};
      incidentDrafts.set(reference, draft);
      activeIncident.reference = reference;
      const body = kind === "early"
        ? earlyReview(trip, response)
        : serviceReview(routeId, response, draft, reference);
      content.innerHTML = `
        <div class="case-heading">
          <div class="eyebrow">${reference} · ${route.stop} → ${route.direction} · ${example ? "Example" : "Demo"}</div>
          <h2 id="incident-title">${body.title}</h2>
        </div>
        <div class="case-body">${body.content}</div>
        <div class="case-footer">${body.actions}</div>`;
      const field = $("#incident-note");
      if (field) field.value = draft.note;
      updateCaseNotice();
    }
    openDialog(dialog);
    dialog.scrollTop = 0;
    const title = $("#incident-title");
    title.tabIndex = -1;
    title.focus({preventScroll: true});
  }

  function noteField(label, placeholder) {
    return `<label class="field-label" for="incident-note">${label}</label>
      <textarea id="incident-note" rows="2" maxlength="500" placeholder="${placeholder}"></textarea>
      <p class="form-error" id="response-error" role="alert" hidden></p>`;
  }

  function savedNote(label, value) {
    return value ? `<div class="case-note"><strong>${label}</strong><span>${escapeHTML(value)}</span></div>` : "";
  }

  function actionButton(action, label, secondary = false) {
    const style = secondary ? "button-outline" : "button-dark";
    return `<button type="button" class="button ${style}" data-action="${action}">${label}</button>`;
  }

  function earlyReview(trip, response) {
    const reviewed = response.acknowledged;
    return {
      title: "Early departure recorded",
      content: `
        <p>${trip.id} left at ${formatTime(trip.time)}, five minutes ahead of its ${formatTime(trip.planned)} departure.</p>
        <div class="case-status">
          <strong>${reviewed ? "Review recorded" : "Awaiting review"}</strong>
          <span>${reviewed ? "Completed" : "Terminal controller"}</span>
        </div>
        ${reviewed ? savedNote("Follow-up", response.earlyNote)
          : noteField("Follow-up note (optional)", "Add a point for the next dispatch briefing.")}`,
      actions: reviewed
        ? '<button class="button button-outline" type="button" data-close>Close review</button>'
        : actionButton("acknowledge", "Acknowledge &amp; record follow-up")
    };
  }

  function progressSteps(flow) {
    const labels = ["Incident", "Request", "Review", "Departure", "Completed"];
    return `<ol class="case-progress" aria-label="Response progress">${labels.map((label, index) => {
      const current = index === flow.index ? ' aria-current="step"' : "";
      const done = index < flow.index ? ' class="step-done"' : "";
      return `<li${current}${done}>${label}</li>`;
    }).join("")}</ol>`;
  }

  function resourcesAvailable(standby) {
    return standby.vehicle.available && standby.driver.available;
  }

  function checksComplete(standby, draft) {
    return resourcesAvailable(standby) && draft.vehicle && draft.driver;
  }

  function resourceChecks(route, draft) {
    const {standby, buses, target} = route;
    const gap = standby.departure - buses[1].time;
    const rows = ["vehicle", "driver"].map(key => {
      const resource = standby[key];
      const label = key === "vehicle" ? "Standby bus" : "Standby driver";
      const checked = draft[key] && resource.available;
      return `<label class="resource-row${resource.available ? "" : " unavailable"}">
        <input type="checkbox" data-resource="${key}" aria-label="Verify ${resource.id} · ${label}" aria-describedby="detail-${key}"
          ${checked ? "checked" : ""} ${resource.available ? "" : "disabled"}>
        <span><strong>${resource.id} · ${label}</strong><small id="detail-${key}">${resource.detail}</small></span>
        <span class="check-state">${resource.available ? (checked ? "Verified" : "Available") : "Unavailable"}</span>
      </label>`;
    });
    const forecast = buses[2].time - buses[1].time;
    const impact = resourcesAvailable(standby)
      ? `If ${standby.vehicle.id} departs at <strong>${formatTime(standby.departure)}</strong>, the interval drops from <strong>${forecast} to ${gap} min</strong> · Target ${target} min`
      : `<strong>Unable to dispatch at ${formatTime(standby.departure)}.</strong> Approval is blocked until both resources are available.`;
    return `<fieldset class="resource-checks">
      <legend>Resource availability</legend>
      <span id="verified-count" role="status">${Number(draft.vehicle) + Number(draft.driver)} of 2 verified</span>
      <div class="resource-grid">${rows.join("")}</div>
      <p class="case-projection">${impact}</p>
    </fieldset>`;
  }

  function serviceReview(id, response, draft, reference) {
    const route = routes[id];
    const flow = workflow(id);
    const {standby, buses} = route;
    const trip = buses[2];
    const departure = currentBuses(id)[2];
    const interval = departure.time - buses[1].time;
    const reviewing = response.request === "pending" && session?.role === "supervisor";
    const notice = '<button type="button" class="text-button case-notice" data-action="notice" aria-live="polite"></button>';
    const title = reviewing ? (standby ? "Review replacement request" : "Review dispatch adjustment")
      : departure.observed ? "Departure confirmed" : route.title;
    let content = `
      ${progressSteps(flow)}
      <div class="case-status">
        <strong>${flow.label}</strong>
        <span>${departure.observed ? "Case closed" : "Current owner · " + flow.owner}</span>
        <p>${flow.next}</p>
      </div>
      <div class="case-evidence">
        <div><small>Driver report · ${route.reported}</small><strong>${trip.id} · ${route.reason}</strong></div>
        <div><small>Planned</small><strong>${formatTime(trip.planned)}</strong></div>
        <div><small>${departure.observed ? "Departed" : "Forecast"}</small><strong>${formatTime(departure.time)}</strong></div>
        <div><small>Interval / target</small><strong>${interval} / ${route.target} min</strong></div>
      </div>
      ${savedNote("Controller request", response.requestNote)}
      ${savedNote("Previous note · source unconfirmed", response.legacyNote)}`;
    if (["approved", "declined", "completed"].includes(response.request) && recordedDecision(reference)) {
      content += '<button type="button" class="text-button case-record" data-action="view-decision">View decision in Response activity</button>';
    }
    let actions;
    switch (response.request) {
      case "pending":
        if (reviewing) {
          if (standby) content += resourceChecks(route, draft);
          content += noteField("Supervisor note (required to decline)", "Record availability or explain why you are declining.");
          const approve = standby ? "Approve replacement" : "Approve response";
          const blocked = standby && !checksComplete(standby, draft);
          actions = actionButton("decline", "Decline request", true)
            + `<button type="button" class="button button-dark" data-action="approve"
                ${blocked ? "disabled" : ""}>${approve}</button>`;
        } else {
          actions = actionButton("supervisor-login", "Review as demo supervisor");
        }
        break;
      case "approved":
        content += savedNote("Supervisor note", response.supervisorNote);
        if (standby && response.verified) {
          content += `<p class="case-assignment">Verified · ${standby.vehicle.id} with driver ${standby.driver.id}</p>`;
        }
        content += `<p class="case-projection">The forecast stays at ${formatTime(trip.time)} until the terminal confirms departure.</p>`;
        actions = session?.role === "controller"
          ? actionButton("confirm", `Confirm ${standby?.vehicle.id || trip.id} departure at ${formatTime(SCENARIO_TIME)} (demo)`)
          : actionButton("controller-login", "Continue as demo controller");
        break;
      case "completed":
        content += savedNote("Supervisor note", response.supervisorNote);
        content += `<p class="case-assignment">${departure.id} departed at ${formatTime(departure.time)}.
          Previous departure ${formatTime(buses[1].time)} · Confirmed interval ${interval} min.</p>`;
        actions = '<button type="button" class="button button-outline" data-close>Back to dashboard</button>';
        break;
      default:
        content += savedNote("Reason for declining", response.supervisorNote);
        content += noteField("Response note (optional)", "Add context for the depot supervisor.");
        actions = actionButton("request", standby ? "Request replacement bus" : "Request dispatch adjustment");
    }
    return {title, content, actions: notice + actions};
  }

  $("#incident-content").addEventListener("input", event => {
    const draft = incidentDrafts.get(activeIncident?.reference);
    if (!draft) return;
    const field = event.target;
    if (field.id === "incident-note") draft.note = field.value;
    $("#response-error").hidden = true;
    $("#incident-note").removeAttribute("aria-invalid");
    $("#incident-note").removeAttribute("aria-describedby");
    const key = field.dataset.resource;
    if (!key) return;
    draft[key] = field.checked;
    field.closest("label").querySelector(".check-state").textContent = field.checked ? "Verified" : "Available";
    $("#verified-count").textContent = `${Number(draft.vehicle) + Number(draft.driver)} of 2 verified`;
    const standby = routes[activeIncident.routeId].standby;
    $('#incident-content [data-action="approve"]').disabled = !checksComplete(standby, draft);
  });

  function runIncidentAction(action) {
    const incident = {...activeIncident};
    const id = incident.routeId;
    const route = routes[id];
    const draft = incidentDrafts.get(incident.reference);
    const note = draft.note.trim();
    if (action === "supervisor-login" || action === "controller-login") {
      requireLogin(showIncident, action === "supervisor-login" ? "supervisor" : "controller");
      return;
    }
    if (action === "notice") {
      prepareNotice();
      return;
    }
    if (action === "view-decision") {
      const decision = recordedDecision(incident.reference);
      if (decision) {
        closeDialog($("#incident-dialog"));
        renderActivities(decision);
        const entry = $("#recorded-decision");
        entry.focus({preventScroll: true});
        entry.scrollIntoView({block: "center"});
      }
      return;
    }
    if (action === "decline" && !note) {
      const error = $("#response-error");
      error.textContent = "Add a reason before declining the request.";
      error.hidden = false;
      $("#incident-note").setAttribute("aria-invalid", "true");
      $("#incident-note").setAttribute("aria-describedby", "response-error");
      $("#incident-note").focus();
      return;
    }
    const role = ["approve", "decline"].includes(action) ? "supervisor" : "controller";
    requireLogin(() => {
      const response = state.routeStates[id];
      const reference = incident.reference;
      if (action === "acknowledge" && !response.acknowledged) {
        response.acknowledged = true;
        response.earlyNote = note;
        log("Early departure reviewed", `${reference} · ${note || "Follow-up recorded for the next dispatch briefing."}`);
      } else if (action === "request" && ["none", "declined"].includes(response.request)) {
        response.request = "pending";
        response.requestNote = note;
        response.supervisorNote = "";
        response.verified = false;
        log(route.standby ? "Replacement requested" : "Dispatch adjustment requested",
          `${reference} · Awaiting supervisor review${note ? " · " + note : ""}`);
      } else if (action === "approve" && response.request === "pending") {
        if (route.standby && !checksComplete(route.standby, draft)) return;
        response.request = "approved";
        response.supervisorNote = note;
        response.verified = Boolean(route.standby);
        const assignment = route.standby ? `Verified ${route.standby.vehicle.id} + ${route.standby.driver.id} · ` : "";
        log("Operational response approved", `${reference} · ${assignment}Awaiting departure confirmation${note ? " · " + note : ""}`, reference);
      } else if (action === "decline" && response.request === "pending") {
        response.request = "declined";
        response.supervisorNote = note;
        log("Response request declined", `${reference} · ${note}`, reference);
      } else if (action === "confirm" && response.request === "approved") {
        response.request = "completed";
        log("Departure confirmed", `${reference} · ${currentBuses(id)[2].id} departed at ${formatTime(SCENARIO_TIME)} (demo)`);
      } else {
        return;
      }
      incidentDrafts.delete(reference);
      showIncident();
    }, role);
  }

  const noticeEditor = $("#notice-message");

  function showNoticeError(message = "") {
    const error = $("#notice-error");
    error.hidden = !message;
    error.textContent = message;
    if (message) {
      noticeEditor.setAttribute("aria-invalid", "true");
      noticeEditor.focus();
    } else {
      noticeEditor.removeAttribute("aria-invalid");
    }
  }

  function prepareNotice() {
    requireLogin(() => {
      const {details, saved, draft, previous} = noticeReview(selectedRoute);
      $("#notice-route").textContent = details.routeName;
      $("#notice-timing").textContent = details.timing;
      $("#notice-context").hidden = !previous;
      $("#notice-warning").textContent = "Compare the old wording with the current departure below.";
      $("#previous-notice").open = false;
      $("#previous-wording").textContent = previous || "";
      $("#refresh-notice").hidden = false;
      noticeEditor.value = draft?.advice ?? saved?.advice ?? "";
      showNoticeError();
      openDialog($("#notice-dialog"));
    });
  }

  function rememberNotice() {
    const {details, previous, saved, draft} = noticeReview(selectedRoute);
    const advice = noticeEditor.value;
    const fallback = draft?.fallback ?? saved?.advice ?? "";
    noticeDrafts.set(selectedRoute, {
      advice, fallback, source: details.source, message: passengerMessage(details, advice), previous
    });
    showNoticeError();
  }

  // Catch pasted estimates, even when the old message has been reworded.
  function containsServiceDetails(text) {
    const normalized = text.normalize("NFKC");
    const clock = /\b(?:[01]?\d|2[0-3])\s*[:.]\s*[0-5]\d|\b(?:[01]\d|2[0-3])[0-5]\d\b|\b\d{1,2}\s*[ap]\.?m\b/i;
    const trip = /\b(?:RK\s*\d+|depart(?:ed|ing|s)?|next departure|has left|will leave)\b/i;
    return clock.test(normalized) || trip.test(normalized);
  }

  $("#notice-dialog").addEventListener("close", updateCaseNotice);
  $("#passenger-update-button").addEventListener("click", prepareNotice);
  $("#review-notice").addEventListener("click", prepareNotice);
  noticeEditor.addEventListener("input", rememberNotice);
  $("#refresh-notice").addEventListener("click", () => {
    const {details, draft} = noticeReview(selectedRoute);
    $("#notice-timing").textContent = details.timing;
    if (containsServiceDetails(noticeEditor.value)) {
      noticeEditor.value = draft?.fallback ?? "";
      rememberNotice();
    }
    $("#previous-notice").open = false;
    $("#notice-warning").textContent = "Latest details applied. Check your additional guidance before saving.";
    noticeEditor.focus();
  });
  $("#notice-form").addEventListener("submit", event => {
    event.preventDefault();
    const advice = noticeEditor.value.trim();
    if (containsServiceDetails(advice)) {
      showNoticeError("Remove the time, bus number or departure statement. The board supplies these details above.");
      return;
    }
    const details = serviceDetails(selectedRoute);
    state.notices[selectedRoute] = {
      source: details.source, message: passengerMessage(details, advice), advice
    };
    noticeDrafts.delete(selectedRoute);
    log("Passenger notice preview saved", `${selectedRoute} · Demo preview only`);
    closeDialog($("#notice-dialog"));
    notify("Notice preview saved below the dashboard. Nothing was sent to passengers.");
  });

  // Native dialogs provide focus containment and Escape-to-close behaviour.
  $$("dialog").forEach(dialog => {
    dialog.addEventListener("close",syncModalLock);
    dialog.addEventListener("click",event => {
      if (event.target.closest("[data-close]")) closeDialog(dialog);
      else if (event.target===dialog) {
        const box = dialog.getBoundingClientRect();
        if (event.clientX<box.left || event.clientX>box.right || event.clientY<box.top || event.clientY>box.bottom) closeDialog(dialog);
      }
    });
  });

  $("#route-select").addEventListener("change",event => { selectedRoute = event.target.value; render(); });
  $("#alerts-list").addEventListener("click",event => { const button = event.target.closest("[data-review]"); if (button) openIncident(button.dataset.review); });
  $("#departures-body").addEventListener("click",event => { const button = event.target.closest("[data-trip]"); if (button) openIncident(button.dataset.kind,Number(button.dataset.trip)); });
  $("#incident-content").addEventListener("click",event => { const button = event.target.closest("[data-action]"); if (button) runIncidentAction(button.dataset.action); });

  $("#login-button").addEventListener("click",() => {
    if (!session) { openLogin(); return; }
    $("#account-info").innerHTML = `<div class="account-card"><strong>${session.name}</strong><span>${session.email}</span><small>${session.role==="supervisor" ? "Review and approve operational requests." : "Monitor services, request responses and confirm departures."}</small></div><p>Switch roles by logging out and using the other demo account. These are demonstration accounts only.</p>`;
    openDialog($("#account-dialog"));
  });
  $("#fill-credentials").addEventListener("click",() => {
    const role = $('#login-form input[name="role"]:checked').value;
    $("#login-email").value = `${role}@rapidkl.demo`;
    $("#login-password").value = DEMO_PASSWORD;
    $("#login-error").hidden = true;
  });
  $$('#login-form input[name="role"]').forEach(input => input.addEventListener("change",() => {
    $("#login-email").value = ""; $("#login-password").value = ""; $("#login-error").hidden = true;
  }));
  $("#toggle-password").addEventListener("click",() => {
    const show = $("#login-password").type === "password";
    $("#login-password").type = show ? "text" : "password";
    $("#toggle-password").setAttribute("aria-label",show ? "Hide password" : "Show password");
    $("#toggle-password").setAttribute("aria-pressed",String(show));
  });
  $("#login-form").addEventListener("submit",event => {
    event.preventDefault();
    const role = $('#login-form input[name="role"]:checked').value;
    if ($('#login-email').value.trim().toLowerCase()!==`${role}@rapidkl.demo` || $('#login-password').value!==DEMO_PASSWORD) {
      $("#login-error").textContent = "Use Fill demo credentials for the selected role, then log in.";
      $("#login-error").hidden = false; return;
    }
    if (requiredLoginRole && role !== requiredLoginRole) {
      $("#login-error").textContent = `This action requires the ${requiredLoginRole} demo account. Choose that role and fill its demo credentials.`;
      $("#login-error").hidden = false; return;
    }
    session = makeSession(role);
    if (!example) {
      try { sessionStorage.setItem(SESSION_KEY, JSON.stringify({role})); } catch (_) { /* Retain in memory. */ }
    }
    $("#login-password").value = "";
    closeDialog($("#login-dialog")); render();
    const callback = afterLogin; afterLogin = null; requiredLoginRole = null;
    if (callback) callback(); else notify(`Signed in as ${session.name.toLowerCase()}.`);
  });
  $("#logout-button").addEventListener("click",() => {
    session = null; afterLogin = null;
    if (!example) {
      try { sessionStorage.removeItem(SESSION_KEY); } catch (_) { /* Already cleared in memory. */ }
    }
    closeDialog($("#account-dialog")); render(); notify("You have logged out of the demo account.");
  });

  $("#support-button").addEventListener("click",() => {
    $("#support-form").reset(); $("#support-form").hidden = false; $("#enquiry-success").hidden = true;
    openDialog($("#support-dialog"));
  });
  $("#support-form").addEventListener("submit",event => {
    event.preventDefault();
    const message = $("#enquiry-message").value.trim();
    if (message.length<10) { $("#enquiry-message").setCustomValidity("Write at least 10 characters."); $("#enquiry-message").reportValidity(); return; }
    const ticket = `DEMO-${String(state.enquiries.length+1).padStart(4,"0")}`;
    state.enquiries.push({ticket,topic:$("#enquiry-topic").value,message}); persist();
    $("#support-form").hidden = true;
    $("#enquiry-success").innerHTML = `<strong>Demo enquiry saved · ${ticket}</strong><p>This record stays on this device and has not been sent to Rapid KL. For actual assistance, use 03-7885 2585 or suggest@rapidkl.com.my.</p>`;
    $("#enquiry-success").hidden = false;
  });
  $("#enquiry-message").addEventListener("input",event => event.target.setCustomValidity(""));
  $("#privacy-button").addEventListener("click",() => openDialog($("#about-dialog")));
  $("#supervisor-demo").addEventListener("click", () => openDialog($("#example-dialog")));
  $("#example-dialog").addEventListener("click", event => {
    const option = event.target.closest("[data-driver]");
    if (!option) return;
    if (example === option.dataset.driver) location.reload();
    else location.href = "?driver=" + option.dataset.driver + "#dashboard";
  });
  $("#reset-demo").addEventListener("click", () => {
    if (example) location.reload();
    else openDialog($("#reset-dialog"));
  });
  $("#confirm-reset").addEventListener("click", () => {
    state = freshState();
    incidentDrafts.clear();
    noticeDrafts.clear();
    persist();
    render();
    closeDialog($("#reset-dialog"));
    notify("Demo responses, notices and enquiries have been reset.");
  });

  $("#mobile-menu").addEventListener("click",() => {
    const expanded = $("#mobile-menu").getAttribute("aria-expanded")!=="true";
    $("#mobile-menu").setAttribute("aria-expanded",String(expanded));
    $("#mobile-menu").setAttribute("aria-label",expanded ? "Close navigation" : "Open navigation");
    $("#main-nav").classList.toggle("is-open",expanded);
  });
  $$(".nav-link").forEach(link => link.addEventListener("click",() => {
    $("#main-nav").classList.remove("is-open"); $("#mobile-menu").setAttribute("aria-expanded","false"); $("#mobile-menu").setAttribute("aria-label","Open navigation");
  }));
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(entries => {
      const visible = entries.filter(entry => entry.isIntersecting).sort((a,b) => b.intersectionRatio-a.intersectionRatio)[0];
      if (!visible) return;
      $$(".nav-link").forEach(link => {
        const active = link.getAttribute("href")===`#${visible.target.id}`;
        link.classList.toggle("active",active);
        if (active) link.setAttribute("aria-current","location"); else link.removeAttribute("aria-current");
      });
    },{rootMargin:"-100px 0px -45% 0px",threshold:[0,.1,.3]});
    $$("main>section[id]").forEach(section => observer.observe(section));
  }
  render();
  if (example) {
    $("#exit-example").hidden = false;
    $("#reset-demo").textContent = "Restart example";
    openIncident("gap");
  }
})();
