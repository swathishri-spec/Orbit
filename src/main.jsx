import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

const statusNames = ["To Do", "In Progress", "In Review", "Changes Requested", "Approved", "Completed"];
const priorities = ["Low", "Medium", "High", "Urgent"];
const heroFlowPaths = [
  "M-50 260C190 30 380 20 540 240s300 270 520 80 310-140 450-80",
  "M-40 320C180 95 390 80 560 285s285 255 500 75 330-110 440-40",
  "M-20 380C185 165 410 150 580 330s270 230 480 72 350-70 440-15",
  "M-20 445C180 235 420 220 602 370s255 210 460 70 375-35 435 10",
  "M-30 510C180 300 425 295 620 418s240 190 435 75 390 4 435 32",
  "M-30 575C190 370 445 370 638 470s225 165 420 78 390 35 432 58",
  "M-40 640C205 445 465 445 660 525s220 145 400 85 400 70 430 84",
  "M-40 705C220 520 480 520 680 580s220 120 390 92 390 105 420 118",
  "M-30 770C230 600 500 590 700 640s205 100 380 100 375 140 410 150",
  "M0 835C260 680 520 670 720 700s210 80 360 112 380 160 420 172",
];
const api = async (path, options = {}) => {
  const response = await fetch(`/api${path}`, {
    credentials: "same-origin",
    ...options,
    headers: options.body instanceof FormData ? options.headers : { "Content-Type": "application/json", ...options.headers },
  });
  const data = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new Error(data?.error || "Something went wrong.");
  return data;
};
const json = (body) => ({ method: "POST", body: JSON.stringify(body) });
const dateLabel = (value) => value ? new Date(`${value}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "No date";
const initials = (name = "") => name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
const statusClass = (status = "") => status.toLowerCase().replaceAll(" ", "-");

function getDashboardSections(role) {
  const isEmployee = role === "employee";
  const sections = [
    { id: "overview-hero", label: "Overview" },
    { id: isEmployee ? "dashboard-focus" : "dashboard-team-priorities", label: isEmployee ? "My Focus Today" : "Team priorities" },
  ];
  if (!isEmployee) sections.push({ id: "dashboard-project-hub", label: "Project hub" });
  sections.push(
    { id: "dashboard-radar-priorities", label: isEmployee ? "Priority tasks" : "Blocker Radar" },
    { id: "dashboard-stats", label: "Key stats" },
    { id: "dashboard-journey", label: "Task journey" },
    { id: "dashboard-activity", label: "Recent activity" },
    { id: "dashboard-closing", label: "Next steps" },
  );
  return sections;
}

function App() {
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState("");
  const [page, setPage] = useState("Overview");
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [overviewScrolled, setOverviewScrolled] = useState(false);
  const [activeDashboardSection, setActiveDashboardSection] = useState("overview-hero");
  const headerMenuButtonRef = useRef(null);
  const headerMenuRef = useRef(null);
  const accountButtonRef = useRef(null);
  const accountMenuRef = useRef(null);
  const [view, setView] = useState("Table");
  const [tasks, setTasks] = useState([]);
  const [projects, setProjects] = useState([]);
  const [organization, setOrganization] = useState({ departments: [], teams: [], employees: [], leads: [] });
  const [dashboard, setDashboard] = useState({ counts: {}, workload: [], progress: [], projectProgress: [] });
  const [dashboardReady, setDashboardReady] = useState(false);
  const [dashboardLoadError, setDashboardLoadError] = useState("");
  const [notifications, setNotifications] = useState([]);
  const [filters, setFilters] = useState({ employeeId: "", projectId: "", status: "", priority: "", deadline: "" });
  const [selectedTask, setSelectedTask] = useState(null);
  const [modal, setModal] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    if (!user) return;
    try {
      const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
      const suffix = query.toString() ? `?${query}` : "";
      const [nextTasks, nextProjects, nextOrganization, nextDashboard, nextNotifications] = await Promise.all([
        api(`/tasks${suffix}`), api("/projects"), api("/organization"), api(`/dashboard${suffix}`), api("/notifications"),
      ]);
      setTasks(nextTasks);
      setProjects(nextProjects);
      setOrganization(nextOrganization);
      setDashboard(nextDashboard);
      setNotifications(nextNotifications);
      setDashboardReady(true);
      setDashboardLoadError("");
    } catch (reason) {
      setError(reason.message);
      setDashboardLoadError(reason.message);
    }
  }, [user, filters]);

  useEffect(() => {
    api("/auth/me").then(setUser).catch(() => setUser(null)).finally(() => setAuthReady(true));
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    if (!headerMenuOpen) return undefined;
    headerMenuRef.current?.querySelector("button")?.focus();
    const closeOnEscape = (event) => {
      if (event.key === "Escape") {
        setHeaderMenuOpen(false);
        headerMenuButtonRef.current?.focus();
      }
    };
    const closeOutside = (event) => {
      if (!headerMenuRef.current?.contains(event.target) && !headerMenuButtonRef.current?.contains(event.target)) {
        setHeaderMenuOpen(false);
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    document.addEventListener("pointerdown", closeOutside);
    return () => {
      window.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("pointerdown", closeOutside);
    };
  }, [headerMenuOpen]);
  useEffect(() => {
    if (!accountMenuOpen) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") {
        setAccountMenuOpen(false);
        accountButtonRef.current?.focus();
      }
    };
    const closeOutside = (event) => {
      if (!accountMenuRef.current?.contains(event.target) && !accountButtonRef.current?.contains(event.target)) {
        setAccountMenuOpen(false);
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    document.addEventListener("pointerdown", closeOutside);
    return () => {
      window.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("pointerdown", closeOutside);
    };
  }, [accountMenuOpen]);
  useEffect(() => {
    const updateScrollState = () => setOverviewScrolled(window.scrollY > 72);
    updateScrollState();
    window.addEventListener("scroll", updateScrollState, { passive: true });
    return () => window.removeEventListener("scroll", updateScrollState);
  }, []);
  useEffect(() => {
    if (page !== "Overview" || !user) return undefined;
    const sections = getDashboardSections(user.role);
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting)
        .sort((first, second) => second.intersectionRatio - first.intersectionRatio)[0];
      if (visible) setActiveDashboardSection(visible.target.id);
    }, { rootMargin: "-16% 0px -66% 0px", threshold: [0, 0.12, 0.35] });
    sections.forEach(({ id: sectionId }) => {
      const element = document.getElementById(sectionId);
      if (element) observer.observe(element);
    });
    return () => observer.disconnect();
  }, [page, user?.role]);
  useEffect(() => {
    if (page !== "Overview" || !user) return undefined;
    const header = document.querySelector(".overview-header");
    const links = header?.querySelector(".header-links");
    const magneticItems = [...(header?.querySelectorAll("[data-header-magnetic] .header-magnetic-content") || [])];
    if (!header) return undefined;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let active = false;
    let frame = 0;
    let focusFrame = 0;
    let returnTimer = 0;
    let latestPointer = null;

    const setHighlight = (button) => {
      if (!links) return;
      if (!button) {
        links.style.setProperty("--header-highlight-opacity", "0");
        return;
      }
      const bounds = button.getBoundingClientRect();
      const parent = links.getBoundingClientRect();
      links.style.setProperty("--header-highlight-x", `${bounds.left - parent.left - 10}px`);
      links.style.setProperty("--header-highlight-y", `${bounds.top - parent.top + (bounds.height - 36) / 2}px`);
      links.style.setProperty("--header-highlight-width", `${bounds.width + 20}px`);
      links.style.setProperty("--header-highlight-opacity", "1");
    };
    const focusedLink = () => links?.contains(document.activeElement)
      ? document.activeElement.closest("button")
      : null;
    const stopReturnTimer = () => {
      if (returnTimer) window.clearTimeout(returnTimer);
      returnTimer = 0;
    };
    const resetMagnetic = (easeBack) => {
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
      latestPointer = null;
      stopReturnTimer();
      header.classList.toggle("motion-returning", easeBack);
      magneticItems.forEach((item) => {
        item.style.setProperty("--header-pull-x", "0px");
        item.style.setProperty("--header-pull-y", "0px");
      });
      if (easeBack) returnTimer = window.setTimeout(() => header.classList.remove("motion-returning"), 430);
    };
    const moveMagneticItems = (event) => {
      if (!active || (event.pointerType !== "mouse" && event.pointerType !== "pen")) return;
      latestPointer = { x: event.clientX, y: event.clientY };
      header.classList.remove("motion-returning");
      stopReturnTimer();
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        if (!active || !latestPointer) return;
        const { x: pointerX, y: pointerY } = latestPointer;
        magneticItems.forEach((item) => {
          const bounds = item.parentElement.getBoundingClientRect();
          if (!bounds.width || !bounds.height) {
            item.style.setProperty("--header-pull-x", "0px");
            item.style.setProperty("--header-pull-y", "0px");
            return;
          }
          const deltaX = pointerX - (bounds.left + bounds.width / 2);
          const deltaY = pointerY - (bounds.top + bounds.height / 2);
          const distance = Math.hypot(deltaX, deltaY);
          const influence = Math.max(0, 1 - distance / 150);
          const x = Math.max(-5, Math.min(5, deltaX * .18 * influence));
          const y = Math.max(-5, Math.min(5, deltaY * .18 * influence));
          item.style.setProperty("--header-pull-x", `${x}px`);
          item.style.setProperty("--header-pull-y", `${y}px`);
        });
      });
    };
    const showHoveredLink = (event) => {
      if (!active || (event.pointerType !== "mouse" && event.pointerType !== "pen")) return;
      const button = event.target.closest("button");
      if (button && links?.contains(button)) setHighlight(button);
    };
    const hidePointerHighlight = () => {
      if (!focusedLink()) setHighlight(null);
    };
    const focusLink = (event) => {
      if (active && links?.contains(event.target)) setHighlight(event.target.closest("button"));
    };
    const blurLink = () => {
      if (focusFrame) window.cancelAnimationFrame(focusFrame);
      focusFrame = window.requestAnimationFrame(() => {
        focusFrame = 0;
        if (!focusedLink() && !links?.matches(":hover")) setHighlight(null);
      });
    };
    const leaveHeader = () => {
      resetMagnetic(true);
      if (!focusedLink()) setHighlight(null);
    };
    const enable = () => {
      if (active || reducedMotion.matches || document.hidden) return;
      active = true;
      header.addEventListener("pointermove", moveMagneticItems, { passive: true });
      header.addEventListener("pointerleave", leaveHeader);
      links?.addEventListener("pointerover", showHoveredLink);
      links?.addEventListener("pointerleave", hidePointerHighlight);
      links?.addEventListener("focusin", focusLink);
      links?.addEventListener("focusout", blurLink);
    };
    const disable = () => {
      if (active) {
        active = false;
        header.removeEventListener("pointermove", moveMagneticItems);
        header.removeEventListener("pointerleave", leaveHeader);
        links?.removeEventListener("pointerover", showHoveredLink);
        links?.removeEventListener("pointerleave", hidePointerHighlight);
        links?.removeEventListener("focusin", focusLink);
        links?.removeEventListener("focusout", blurLink);
      }
      resetMagnetic(false);
      setHighlight(null);
      if (focusFrame) window.cancelAnimationFrame(focusFrame);
      focusFrame = 0;
      header.classList.remove("motion-returning");
    };
    const syncMotion = () => {
      if (reducedMotion.matches || document.hidden) disable();
      else enable();
    };

    syncMotion();
    reducedMotion.addEventListener("change", syncMotion);
    document.addEventListener("visibilitychange", syncMotion);
    return () => {
      reducedMotion.removeEventListener("change", syncMotion);
      document.removeEventListener("visibilitychange", syncMotion);
      disable();
      ["--header-highlight-x", "--header-highlight-y", "--header-highlight-width", "--header-highlight-opacity"]
        .forEach((property) => links?.style.removeProperty(property));
      magneticItems.forEach((item) => {
        item.style.removeProperty("--header-pull-x");
        item.style.removeProperty("--header-pull-y");
      });
    };
  }, [page, user]);

  const openTask = async (taskId) => {
    try {
      setSelectedTask(await api(`/tasks/${taskId}`));
      setError("");
    } catch (reason) { setError(reason.message); }
  };
  const run = async (action) => {
    setBusy(true);
    setError("");
    try {
      await action();
      await refresh();
      if (selectedTask) await openTask(selectedTask.id);
    } catch (reason) {
      setError(reason.message);
    } finally { setBusy(false); }
  };
  const dismissNotification = async (notification) => {
    await api(`/notifications/${notification.id}/read`, { method: "PATCH" });
    await refresh();
    if (notification.task_id) await openTask(notification.task_id);
  };
  const navigatePage = (nextPage) => {
    setPage(nextPage);
    setHeaderMenuOpen(false);
    setAccountMenuOpen(false);
    if (nextPage !== page) window.scrollTo({ top: 0, behavior: "auto" });
  };
  const jumpToOverviewSection = (sectionId) => {
    const target = document.getElementById(sectionId);
    if (!target) return;
    setActiveDashboardSection(sectionId);
    setHeaderMenuOpen(false);
    target.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      block: "start",
    });
  };

  if (!authReady) return <div className="loading-screen"><span className="brand-mark">o</span><p>Opening your workspace…</p></div>;
  if (!user) return <Login onLogin={(nextUser) => { setUser(nextUser); setPage("Overview"); }} />;

  const isLead = user.role === "team_lead" || user.role === "admin";
  const nav = isLead ? ["Overview", "Tasks", "Projects", "Team", ...(user.role === "admin" ? ["Organization"] : [])] : ["Overview", "My Tasks"];
  const heading = page === "Tasks" || page === "My Tasks" ? (user.role === "employee" ? "My Tasks" : "Team tasks") : page;
  const dashboardSections = getDashboardSections(user.role);
  const collapsedHeader = page !== "Overview" || overviewScrolled;
  const taskPage = user.role === "employee" ? "My Tasks" : "Tasks";
  const unreadNotifications = notifications.filter((item) => !item.read_at).length;
  const signOut = async () => {
    await api("/auth/logout", { method: "POST" });
    setDashboardReady(false);
    setHeaderMenuOpen(false);
    setAccountMenuOpen(false);
    setUser(null);
  };

  return (
    <div className={`app-shell ${page === "Overview" ? "overview-shell" : "inner-page-shell"}`}>
      <header className={`topbar ${page === "Overview" ? "overview-header" : ""} ${collapsedHeader ? "header-condensed" : ""} ${headerMenuOpen ? "header-menu-open" : ""}`}>
        <button type="button" className="brand header-brand" onClick={() => navigatePage("Overview")} aria-label="Orbit overview">
          <span className="brand-mark" aria-hidden="true">o</span><span>orbit<span className="brand-dot">.</span></span>
        </button>
        <nav className="header-links" aria-label="Primary navigation">
          {page === "Overview" && <span className="header-link-highlight" aria-hidden="true" />}
          {nav.map((item) => <button type="button" key={item} aria-current={page === item ? "page" : undefined}
            className={page === item ? "active" : ""} onClick={() => navigatePage(item)}
            data-header-magnetic={page === "Overview" ? "" : undefined}><span className="header-magnetic-content">{item}</span></button>)}
        </nav>
        {collapsedHeader && <span className="header-section-context" aria-live="polite">
          {page === "Overview" ? dashboardSections.find((section) => section.id === activeDashboardSection)?.label : heading}
        </span>}
        <div className="header-actions">
          <button ref={headerMenuButtonRef} type="button" className={`header-menu-toggle ${collapsedHeader ? "is-visible" : ""}`}
            aria-label={headerMenuOpen ? "Close navigation menu" : "Open navigation menu"} aria-controls="primary-navigation"
            aria-expanded={headerMenuOpen} onClick={() => setHeaderMenuOpen((open) => !open)}
            data-header-magnetic={page === "Overview" ? "" : undefined}>
            <span className="header-magnetic-content"><span className="header-menu-bar" /><span className="header-menu-bar" /></span>
          </button>
          <button type="button" className="header-notifications" aria-label={`Notifications${unreadNotifications ? `, ${unreadNotifications} unread` : ""}`}
            onClick={() => setModal("notifications")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>
            {unreadNotifications > 0 && <i />}
          </button>
          {isLead
            ? <button className="button button-primary top-create" onClick={() => setModal("task")} data-header-magnetic={page === "Overview" ? "" : undefined}>
              <span className="header-magnetic-content"><span className="top-create-icon">+</span> New task</span></button>
            : <button className="button button-primary top-create employee-header-action" onClick={() => navigatePage(taskPage)}
              data-header-magnetic={page === "Overview" ? "" : undefined}><span className="header-magnetic-content">My tasks <span className="top-create-icon">↗</span></span></button>}
          <div className="header-account">
            <button ref={accountButtonRef} type="button" className="account-trigger" aria-label={`${user.name}, ${user.role_label}. Account options`}
              aria-expanded={accountMenuOpen} aria-controls="account-menu" onClick={() => setAccountMenuOpen((open) => !open)}>
              <span className="account-avatar">{initials(user.name)}</span><span className="account-name">{user.name}</span><span className="account-chevron" aria-hidden="true">⌄</span>
            </button>
            {accountMenuOpen && <div ref={accountMenuRef} className="account-menu" id="account-menu">
              <div className="account-menu-profile"><b>{user.name}</b><small>{user.role_label}</small></div>
              <button type="button" onClick={signOut}>Sign out <span aria-hidden="true">↗</span></button>
            </div>}
          </div>
        </div>
      </header>
      {headerMenuOpen && <div ref={headerMenuRef} className="header-menu" id="primary-navigation">
        <div className="header-menu-columns">
          <nav className="header-menu-pages" aria-label="Workspace pages">
            <span className="menu-kicker">WORKSPACE</span>
            {nav.map((item, index) => <button type="button" key={item} aria-current={page === item ? "page" : undefined}
              className={page === item ? "active" : ""} onClick={() => navigatePage(item)}>
              <span className="menu-index">{String(index + 1).padStart(2, "0")}</span>{item}<span className="menu-arrow" aria-hidden="true">↗</span>
            </button>)}
          </nav>
          {page === "Overview" && <nav className="header-menu-sections" aria-label="Overview sections">
            <span className="menu-kicker">ON THIS PAGE</span>
            {dashboardSections.map((section, index) => <button type="button" key={section.id}
              className={activeDashboardSection === section.id ? "active" : ""}
              aria-current={activeDashboardSection === section.id ? "location" : undefined}
              onClick={() => jumpToOverviewSection(section.id)}>
              <span className="menu-index">{String(index + 1).padStart(2, "0")}</span>{section.label}<span className="menu-arrow" aria-hidden="true">↓</span>
            </button>)}
          </nav>}
          {isLead && <div className="header-menu-projects">
            <div className="menu-projects-heading"><span className="menu-kicker">PROJECT SHORTCUTS</span>
              <button type="button" onClick={() => { setHeaderMenuOpen(false); setModal("project"); }}>+ New project</button></div>
            {projects.slice(0, 5).map((project) => <button type="button" key={project.id}
              onClick={() => { setFilters({ ...filters, projectId: project.id }); navigatePage("Tasks"); }}>
              <i />{project.name}<span aria-hidden="true">↗</span>
            </button>)}
            {!projects.length && <p>No projects yet.</p>}
          </div>}
        </div>
      </div>}
      <main className="main-content">
        <section className="page-content">
          {error && <div className="toast-error"><span>{error}</span><button onClick={() => setError("")}>×</button></div>}
          {page === "Overview" && <Dashboard user={user} dashboard={dashboard} dashboardReady={dashboardReady} dashboardError={dashboardLoadError}
            onRetry={refresh} busy={busy} onResolveBlocker={(blockerId, note) => run(() => api(`/blockers/${blockerId}/resolve`, json({ note })))}
            tasks={tasks} projects={projects} notifications={notifications}
            onOpenTask={openTask} onNavigate={navigatePage} onJumpSection={jumpToOverviewSection}
            sections={dashboardSections} activeSection={activeDashboardSection}
            onNotification={dismissNotification} onOpenNotifications={() => setModal("notifications")}
            onCreateProject={() => setModal("project")} />}
          {(page === "Tasks" || page === "My Tasks") && <TaskPage user={user} tasks={tasks} projects={projects}
            employees={organization.employees} filters={filters} setFilters={setFilters} view={view} setView={setView}
            onOpenTask={openTask} onCreate={() => setModal("task")} onCreateFromBrief={() => setModal("brief")} />}
          {page === "Projects" && <ProjectsPage projects={projects} tasks={tasks} busy={busy} onOpenTask={openTask} onCreate={() => setModal("project")}
            onDelete={(project) => {
              if (!window.confirm(`Delete the project "${project.name}"? This cannot be undone.`)) return;
              run(() => api(`/projects/${project.id}`, { method: "DELETE" }));
            }} />}
          {page === "Team" && <TeamPage organization={organization} dashboard={dashboard} />}
          {page === "Organization" && user.role === "admin" && <OrganizationPage organization={organization} onChanged={refresh} />}
        </section>
      </main>

      {selectedTask && <TaskDrawer task={selectedTask} user={user} employees={organization.employees} onClose={() => setSelectedTask(null)}
        onAction={run} busy={busy} />}
      {modal === "task" && <TaskForm user={user} projects={projects} organization={organization} tasks={tasks}
        onClose={() => setModal("")} onSave={(payload) => run(async () => { await api("/tasks", json(payload)); setModal(""); })} busy={busy} />}
      {modal === "brief" && <BriefPlanDialog teams={organization.teams} projects={projects} employees={organization.employees}
        onClose={() => setModal("")} onSave={async (payload) => {
          setBusy(true);
          setError("");
          try {
            await api("/tasks/brief-batch", json(payload));
            await refresh();
            setModal("");
            return "";
          } catch (reason) {
            return reason.message;
          } finally {
            setBusy(false);
          }
        }} />}
      {modal === "project" && <ProjectForm organization={organization} user={user}
        onClose={() => setModal("")} onSave={(payload) => run(async () => { await api("/projects", json(payload)); setModal(""); })} busy={busy} />}
      {modal === "notifications" && <NotificationPanel notifications={notifications} onClose={() => setModal("")} onOpen={dismissNotification} />}
    </div>
  );
}

function Login({ onLogin }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    setLoading(true); setError("");
    try { onLogin(await api("/auth/login", json({ email, password }))); }
    catch (reason) { setError(reason.message); }
    finally { setLoading(false); }
  };
  return <div className="login-page"><div className="login-brand brand"><span className="brand-mark">o</span><span>orbit<span className="brand-dot">.</span></span></div>
    <div className="login-card"><div className="login-kicker">TEAM WORKSPACE</div><h1>Good work starts<br />with a clear plan.</h1><p>Sign in to see what your team is building.</p>
      <form onSubmit={submit}><label>Email address<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        {error && <div className="form-error">{error}</div>}<button className="button button-primary login-button" disabled={loading}>{loading ? "Signing in…" : "Sign in"} <span>→</span></button></form>
    </div><div className="login-footer">A calmer way to move work forward <span>·</span> © 2026 Orbit</div></div>;
}

function Dashboard({ user, dashboard, dashboardReady, dashboardError, onRetry, busy, onResolveBlocker, tasks, projects, notifications, onOpenTask, onNavigate, onJumpSection, sections, activeSection, onNotification, onOpenNotifications, onCreateProject }) {
  const [resolutionNotes, setResolutionNotes] = useState({});
  const [activeRadarId, setActiveRadarId] = useState("");
  const [selectedActivityId, setSelectedActivityId] = useState("");
  const [activeJourneyStep, setActiveJourneyStep] = useState(0);
  const heroRef = useRef(null);
  const isEmployee = user.role === "employee";
  const counts = dashboard.counts || {};
  const taskPage = isEmployee ? "My Tasks" : "Tasks";
  const now = new Date();
  const greeting = now.getHours() < 12 ? "Good morning" : now.getHours() < 18 ? "Good afternoon" : "Good evening";
  const firstName = user.name.split(/\s+/)[0];
  const priorityOrder = ["Urgent", "High", "Medium", "Low"];
  const priorityTasks = [...tasks].sort((first, second) => {
    const priorityDifference = priorityOrder.indexOf(first.priority) - priorityOrder.indexOf(second.priority);
    if (priorityDifference) return priorityDifference;
    if (!first.deadline) return second.deadline ? 1 : 0;
    if (!second.deadline) return -1;
    return first.deadline.localeCompare(second.deadline);
  });
  const cards = [
    { label: isEmployee ? "Assigned to me" : "Assigned tasks", value: dashboardReady ? counts.total ?? 0 : "—", icon: "01" },
    { label: "In progress", value: dashboardReady ? counts.in_progress ?? 0 : "—", icon: "02" },
    { label: "Awaiting review", value: dashboardReady ? counts.in_review ?? 0 : "—", icon: "03" },
    { label: "Completed", value: dashboardReady ? counts.completed ?? 0 : "—", icon: "04" },
  ];
  const journeySteps = statusNames.map((status) => ({
    status,
    count: dashboardReady ? tasks.filter((task) => (isEmployee ? task.viewer_status : task.status) === status).length : "—",
  }));
  const selectedActivity = notifications.find((item) => item.id === selectedActivityId) || notifications[0] || null;
  const encouragement = !dashboardReady
    ? "Your current task picture is on its way."
    : counts.overdue
      ? `${counts.overdue} overdue ${counts.overdue === 1 ? "task needs" : "tasks need"} attention. Start with one clear next step.`
      : counts.due_today
        ? `${counts.due_today} ${counts.due_today === 1 ? "task is" : "tasks are"} due today. Small steps make meaningful progress.`
        : counts.in_review
          ? `${counts.in_review} ${counts.in_review === 1 ? "task is" : "tasks are"} waiting for review. Your work is moving forward.`
          : tasks.length
            ? "Small steps make meaningful progress. Choose one priority to move forward."
            : "Your task list is clear. New assignments will appear here.";

  useEffect(() => {
    if (selectedActivityId && notifications.some((item) => item.id === selectedActivityId)) return;
    setSelectedActivityId(notifications[0]?.id || "");
  }, [notifications, selectedActivityId]);

  useEffect(() => {
    const elements = document.querySelectorAll(".dashboard-page .reveal-item:not(.is-visible)");
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      elements.forEach((element) => element.classList.add("is-visible"));
      heroRef.current?.classList.add("is-inview");
      return undefined;
    }
    const revealObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          revealObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -36px 0px" });
    elements.forEach((element) => revealObserver.observe(element));
    const heroObserver = new IntersectionObserver(([entry]) => {
      heroRef.current?.classList.toggle("is-inview", entry.isIntersecting);
    }, { threshold: 0.1 });
    if (heroRef.current) heroObserver.observe(heroRef.current);
    return () => {
      revealObserver.disconnect();
      heroObserver.disconnect();
    };
  }, [tasks, dashboard, notifications, projects]);

  useEffect(() => {
    const hero = heroRef.current;
    if (!hero) return undefined;
    let frame = 0;
    const updateFade = () => {
      frame = 0;
      const progress = Math.min(window.scrollY / Math.max(window.innerHeight * 0.72, 1), 1);
      hero.style.setProperty("--hero-fade", String(1 - progress));
      hero.style.setProperty("--hero-shift", `${progress * 24}px`);
    };
    const scheduleFade = () => {
      if (!frame) frame = window.requestAnimationFrame(updateFade);
    };
    updateFade();
    window.addEventListener("scroll", scheduleFade, { passive: true });
    return () => {
      window.removeEventListener("scroll", scheduleFade);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    const hero = heroRef.current;
    if (!hero) return undefined;
    const svg = hero.querySelector(".hero-flow-lines");
    const bentMask = hero.querySelector(".hero-bend-mask-circle");
    const baseMask = hero.querySelector(".hero-base-mask-circle");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const center = {
      tiltX: 0, tiltY: 0, orbitX: 0, orbitY: 0, outerX: 0, outerY: 0, innerX: 0, innerY: 0,
      coreX: 0, coreY: 0, coreTiltX: 0, coreTiltY: 0, coreShineX: 35, coreShineY: 25,
      dotsX: 0, dotsY: 0, copyX: 0, copyY: 0,
      pointerX: 50, pointerY: 50, lineX: 720, lineY: 450, lineRadius: 0,
    };
    const current = { ...center };
    const target = { ...center };
    let intersecting = false;
    let pointerAttached = false;
    let frame = 0;
    let lastPointer = null;
    const motionKeys = Object.keys(center);
    const writeMotion = () => {
      hero.style.setProperty("--hero-orbit-tilt-x", `${current.tiltX}deg`);
      hero.style.setProperty("--hero-orbit-tilt-y", `${current.tiltY}deg`);
      hero.style.setProperty("--hero-orbit-x", `${current.orbitX}px`);
      hero.style.setProperty("--hero-orbit-y", `${current.orbitY}px`);
      hero.style.setProperty("--hero-outer-x", `${current.outerX}px`);
      hero.style.setProperty("--hero-outer-y", `${current.outerY}px`);
      hero.style.setProperty("--hero-inner-x", `${current.innerX}px`);
      hero.style.setProperty("--hero-inner-y", `${current.innerY}px`);
      hero.style.setProperty("--hero-core-x", `${current.coreX}px`);
      hero.style.setProperty("--hero-core-y", `${current.coreY}px`);
      hero.style.setProperty("--hero-core-tilt-x", `${current.coreTiltX}deg`);
      hero.style.setProperty("--hero-core-tilt-y", `${current.coreTiltY}deg`);
      hero.style.setProperty("--hero-core-shine-x", `${current.coreShineX}%`);
      hero.style.setProperty("--hero-core-shine-y", `${current.coreShineY}%`);
      hero.style.setProperty("--hero-dots-x", `${current.dotsX}px`);
      hero.style.setProperty("--hero-dots-y", `${current.dotsY}px`);
      hero.style.setProperty("--hero-copy-x", `${current.copyX}px`);
      hero.style.setProperty("--hero-copy-y", `${current.copyY}px`);
      hero.style.setProperty("--hero-pointer-x", `${current.pointerX}%`);
      hero.style.setProperty("--hero-pointer-y", `${current.pointerY}%`);
      bentMask?.setAttribute("cx", String(current.lineX));
      bentMask?.setAttribute("cy", String(current.lineY));
      bentMask?.setAttribute("r", String(current.lineRadius));
      baseMask?.setAttribute("cx", String(current.lineX));
      baseMask?.setAttribute("cy", String(current.lineY));
      baseMask?.setAttribute("r", String(current.lineRadius));
    };
    const animateMotion = () => {
      frame = 0;
      let settling = false;
      motionKeys.forEach((key) => {
        const difference = target[key] - current[key];
        if (Math.abs(difference) < .02) current[key] = target[key];
        else {
          current[key] += difference * .14;
          settling = true;
        }
      });
      writeMotion();
      if (settling) frame = window.requestAnimationFrame(animateMotion);
    };
    const scheduleMotion = () => {
      if (!frame) frame = window.requestAnimationFrame(animateMotion);
    };
    const setPointerTarget = (clientX, clientY) => {
      const bounds = hero.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const x = Math.max(-1, Math.min(1, ((clientX - bounds.left) / bounds.width - .5) * 2));
      const y = Math.max(-1, Math.min(1, ((clientY - bounds.top) / bounds.height - .5) * 2));
      const orbit = hero.querySelector(".hero-orbit-art");
      const orbitX = orbit?.offsetWidth
        ? Math.max(-1, Math.min(1,
          (clientX - bounds.left - orbit.offsetLeft - orbit.offsetWidth / 2) / (orbit.offsetWidth / 2)
        ))
        : x;
      const orbitY = orbit?.offsetHeight
        ? Math.max(-1, Math.min(1,
          (clientY - bounds.top - orbit.offsetTop - orbit.offsetHeight / 2) / (orbit.offsetHeight / 2)
        ))
        : y;
      target.tiltX = -y * 3;
      target.tiltY = x * 3;
      target.orbitX = x * 16;
      target.orbitY = y * 16;
      target.outerX = x * 4;
      target.outerY = y * 4;
      target.innerX = x * 2;
      target.innerY = y * 2;
      target.coreX = x * 4;
      target.coreY = y * 4;
      target.coreTiltX = -orbitY * 5;
      target.coreTiltY = orbitX * 5;
      target.coreShineX = 35 + orbitX * 24;
      target.coreShineY = 25 + orbitY * 24;
      target.dotsX = x * 3;
      target.dotsY = y * 3;
      target.copyX = x * 3.5;
      target.copyY = y * 3.5;
      target.pointerX = Math.max(0, Math.min(100, ((clientX - bounds.left) / bounds.width) * 100));
      target.pointerY = Math.max(0, Math.min(100, ((clientY - bounds.top) / bounds.height) * 100));
      target.lineRadius = 182;
      if (svg) {
        const matrix = svg.getScreenCTM();
        if (matrix) {
          const point = svg.createSVGPoint();
          point.x = clientX;
          point.y = clientY;
          const viewPoint = point.matrixTransform(matrix.inverse());
          target.lineX = Math.max(0, Math.min(1440, viewPoint.x));
          target.lineY = Math.max(0, Math.min(900, viewPoint.y));
        }
      }
      hero.classList.add("pointer-active");
      scheduleMotion();
    };
    const handlePointerMove = (event) => {
      if (event.pointerType !== "mouse" && event.pointerType !== "pen") return;
      lastPointer = { x: event.clientX, y: event.clientY };
      setPointerTarget(event.clientX, event.clientY);
    };
    const handlePointerLeave = () => {
      lastPointer = null;
      hero.classList.remove("pointer-active");
      Object.assign(target, center);
      scheduleMotion();
    };
    const handleScroll = () => {
      if (lastPointer) setPointerTarget(lastPointer.x, lastPointer.y);
    };
    const attachPointer = () => {
      if (pointerAttached) return;
      pointerAttached = true;
      hero.addEventListener("pointermove", handlePointerMove, { passive: true });
      hero.addEventListener("pointerleave", handlePointerLeave);
      hero.addEventListener("pointercancel", handlePointerLeave);
      window.addEventListener("scroll", handleScroll, { passive: true });
    };
    const detachPointer = () => {
      if (!pointerAttached) return;
      pointerAttached = false;
      hero.removeEventListener("pointermove", handlePointerMove);
      hero.removeEventListener("pointerleave", handlePointerLeave);
      hero.removeEventListener("pointercancel", handlePointerLeave);
      window.removeEventListener("scroll", handleScroll);
    };
    const resetMotion = () => {
      detachPointer();
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
      lastPointer = null;
      hero.classList.remove("pointer-active");
      Object.assign(current, center);
      Object.assign(target, center);
      writeMotion();
    };
    const syncMotion = () => {
      const shouldRun = intersecting && !document.hidden && !reducedMotion.matches;
      hero.classList.toggle("motion-paused", !shouldRun);
      if (shouldRun) attachPointer();
      else resetMotion();
    };
    const observer = new IntersectionObserver(([entry]) => {
      intersecting = entry.isIntersecting;
      syncMotion();
    }, { threshold: 0.02 });
    const initialBounds = hero.getBoundingClientRect();
    intersecting = initialBounds.bottom > 0 && initialBounds.top < window.innerHeight;
    observer.observe(hero);
    reducedMotion.addEventListener("change", syncMotion);
    document.addEventListener("visibilitychange", syncMotion);
    syncMotion();
    return () => {
      observer.disconnect();
      reducedMotion.removeEventListener("change", syncMotion);
      document.removeEventListener("visibilitychange", syncMotion);
      resetMotion();
      [
        "--hero-orbit-tilt-x", "--hero-orbit-tilt-y", "--hero-orbit-x", "--hero-orbit-y",
        "--hero-outer-x", "--hero-outer-y",
        "--hero-inner-x", "--hero-inner-y", "--hero-core-x", "--hero-core-y",
        "--hero-core-tilt-x", "--hero-core-tilt-y", "--hero-core-shine-x", "--hero-core-shine-y", "--hero-dots-x",
        "--hero-dots-y", "--hero-copy-x", "--hero-copy-y", "--hero-pointer-x", "--hero-pointer-y",
      ].forEach((property) => hero.style.removeProperty(property));
    };
  }, []);

  useEffect(() => {
    const steps = document.querySelectorAll(".journey-step-anchor");
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting)
        .sort((first, second) => second.intersectionRatio - first.intersectionRatio)[0];
      if (visible) setActiveJourneyStep(Number(visible.target.dataset.stepIndex));
    }, { rootMargin: "-30% 0px -45% 0px", threshold: [0.05, 0.35, 0.7] });
    steps.forEach((step) => observer.observe(step));
    return () => observer.disconnect();
  }, [tasks.length, dashboardReady]);

  const handleNotification = (item) => {
    setSelectedActivityId(item.id);
    onNotification(item);
  };
  const handleResolve = (event, blockerId) => {
    event.preventDefault();
    onResolveBlocker(blockerId, resolutionNotes[blockerId] || "").then(() => {
      setResolutionNotes((current) => ({ ...current, [blockerId]: "" }));
    });
  };

  return <div className="dashboard-page">
    <section ref={heroRef} className="hero-section" id="overview-hero">
      <svg className="hero-flow-lines" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <defs>
          <linearGradient id="hero-line-warm" x1="0" x2="1" y1="0" y2="1">
            <stop offset="0" stopColor="var(--rust-accent)" stopOpacity=".05" /><stop offset=".52" stopColor="var(--rust-bright)" stopOpacity=".7" /><stop offset="1" stopColor="var(--rust-soft)" stopOpacity=".04" />
          </linearGradient>
          <radialGradient id="hero-core-glow"><stop stopColor="var(--rust-glow-color)" stopOpacity=".36" /><stop offset="1" stopColor="var(--rust-bg)" stopOpacity="0" /></radialGradient>
          <radialGradient id="hero-bend-mask-gradient"><stop offset="0" stopColor="white" /><stop offset=".48" stopColor="white" /><stop offset="1" stopColor="black" /></radialGradient>
          <radialGradient id="hero-base-mask-gradient"><stop offset="0" stopColor="black" /><stop offset=".68" stopColor="black" /><stop offset="1" stopColor="white" /></radialGradient>
          <filter id="hero-flow-bend" x="-4%" y="-4%" width="108%" height="108%">
            <feTurbulence type="fractalNoise" baseFrequency=".009 .015" numOctaves="1" seed="7" result="flow-noise" />
            <feDisplacementMap in="SourceGraphic" in2="flow-noise" scale="6" xChannelSelector="R" yChannelSelector="G" />
          </filter>
          <mask id="hero-base-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="1440" height="900">
            <rect width="1440" height="900" fill="white" />
            <circle className="hero-base-mask-circle" cx="720" cy="450" r="0" fill="url(#hero-base-mask-gradient)" />
          </mask>
          <mask id="hero-bend-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="1440" height="900">
            <rect width="1440" height="900" fill="black" />
            <circle className="hero-bend-mask-circle" cx="720" cy="450" r="0" fill="url(#hero-bend-mask-gradient)" />
          </mask>
        </defs>
        <ellipse cx="1010" cy="410" rx="340" ry="310" fill="url(#hero-core-glow)" />
        <g className="hero-flow-base" mask="url(#hero-base-mask)">
          {heroFlowPaths.map((path, index) => <path key={`base-${index}`} d={path} />)}
        </g>
        <g className="hero-flow-bend" filter="url(#hero-flow-bend)" mask="url(#hero-bend-mask)">
          {heroFlowPaths.map((path, index) => <path key={`bend-${index}`} d={path} />)}
        </g>
        <g className="hero-grid-crosshair">
          <path d="M0 470H1440M925 0V900" />
          <path d="M660 470L820 310M660 470L850 610M660 470L470 600M660 470L460 330" />
        </g>
      </svg>
      <div className="hero-orbit-art" aria-hidden="true">
        <svg className="hero-orbit-connectors" viewBox="0 0 460 460">
          <g className="hero-orbit-outer-layer">
            <circle cx="230" cy="230" r="151" />
            <path d="M230 14V128M230 332V446M14 230H128M332 230H446" />
          </g>
          <g className="hero-orbit-inner-layer">
            <circle cx="230" cy="230" r="103" />
            <path d="M77 77L149 149M311 311L383 383M383 77L311 149M149 311L77 383" />
          </g>
          <g className="hero-orbit-dot-layer">
            <circle cx="230" cy="14" r="3" /><circle cx="446" cy="230" r="3" /><circle cx="77" cy="383" r="3" />
          </g>
        </svg>
        <div className="hero-orbit-core-layer"><div className="hero-orbit-core"><span>O</span><i /><i /><i /></div></div>
      </div>
      <div className="hero-topline"><span className="boxed-label">WORK COMMAND CENTER</span><span className="hero-date">{now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</span></div>
      <div className="hero-copy">
        <p className="hero-kicker">A CLEAR VIEW OF WHAT MOVES WORK</p>
        <h1><span>{greeting},</span><br />{firstName}<span className="hero-period">.</span></h1>
        <p className="hero-encouragement">{encouragement}</p>
        {dashboardError && <div className="hero-error" role="alert"><span>{dashboardError}</span><button type="button" onClick={onRetry}>Retry</button></div>}
        <div className="hero-live-counts" aria-label="Live task overview">
          <div><strong>{dashboardReady ? counts.total ?? 0 : "—"}</strong><span>tasks in view</span></div>
          <div><strong>{dashboardReady ? counts.due_today ?? 0 : "—"}</strong><span>due today</span></div>
          <div><strong>{dashboardReady ? counts.overdue ?? 0 : "—"}</strong><span>overdue</span></div>
        </div>
        <button type="button" className="hero-skip-link" onClick={() => onJumpSection(isEmployee ? "dashboard-focus" : "dashboard-radar-priorities")}>
          <span>{isEmployee ? "Skip to My Focus Today" : "Skip to Blocker Radar"}</span><b aria-hidden="true">↓</b>
        </button>
      </div>
      <span className="hero-corner hero-corner-tl" aria-hidden="true" /><span className="hero-corner hero-corner-br" aria-hidden="true" />
    </section>

    {isEmployee ? <section className="dashboard-section focus-section" id="dashboard-focus">
      <div className="dashboard-section-heading centered reveal-item">
        <span className="boxed-label">01 / NEXT BEST STEPS</span><h2>My Focus <em>Today</em></h2>
        <p>Three clear places to put your attention.</p>
      </div>
      {dashboardError ? <DashboardFeatureError error={dashboardError} onRetry={onRetry} />
        : !dashboardReady ? <div className="section-loading"><EmptyState title="Building your focus list." text="Checking your assignments and deadlines." /></div>
          : dashboard.focusToday?.length ? <div className="focus-story-list">{dashboard.focusToday.slice(0, 3).map((task, index) =>
            <button type="button" className={`focus-story-card reveal-item ${index % 2 ? "reverse" : ""}`} style={{ "--reveal-delay": `${index * 120}ms` }}
              key={task.id} onClick={() => onOpenTask(task.id)}>
              <span className="focus-story-copy">
                <span className="focus-story-number">{String(index + 1).padStart(2, "0")}</span>
                <span className="focus-story-label">YOUR NEXT STEP</span>
                <b className="focus-story-title">{task.title}</b>
                <span className="focus-story-project">{task.project_name || task.team_name}</span>
                <span className="focus-story-reasons">{task.focus_reasons.map((reason) => <i key={reason}>{reason}</i>)}</span>
                <span className="focus-story-bottom"><span>{task.deadline ? `Due ${dateLabel(task.deadline)}` : "No due date"}</span><span>{task.progress}% complete</span><b aria-hidden="true">↗</b></span>
              </span>
              <span className="focus-story-visual" aria-hidden="true">
                <span className="focus-visual-orbit orbit-one" /><span className="focus-visual-orbit orbit-two" />
                <span className="focus-visual-core"><b>{String(index + 1).padStart(2, "0")}</b><small>{task.focus_score} pts</small></span>
                <span className="focus-visual-progress" style={{ "--task-progress": `${task.progress}%` }}><i>{task.progress}%</i></span>
              </span>
            </button>)}</div>
            : <div className="section-loading"><EmptyState title="No focus items right now." text="Completed, review, and blocked assignments are left out of this list." /></div>}
    </section> : <section className="dashboard-section team-priority-section" id="dashboard-team-priorities">
      <div className="dashboard-section-heading reveal-item"><span className="boxed-label">01 / THE WORK IN MOTION</span>
        <h2>Start with what <em>matters</em></h2><p>Current priorities, ordered by urgency and deadline.</p></div>
      {!dashboardReady ? <EmptyState title="Loading team priorities." text="Getting the latest tasks for your workspace." />
        : priorityTasks.length ? <div className="team-priority-list">{priorityTasks.slice(0, 3).map((task, index) =>
          <button type="button" className="numbered-task-row reveal-item" style={{ "--reveal-delay": `${index * 90}ms` }} key={task.id} onClick={() => onOpenTask(task.id)}>
            <span className="numbered-task-index">{String(index + 1).padStart(2, "0")}</span>
            <span className={`priority-mark ${statusClass(task.priority)}`} />
            <span className="numbered-task-copy"><b>{task.title}</b><small>{task.project_name || task.team_name} · {task.assignees?.length || 0} assignees</small></span>
            <span className={`status-pill ${statusClass(task.status)}`}>{task.status}</span>
            <span className="numbered-task-deadline">{task.deadline ? `Due ${dateLabel(task.deadline)}` : "No deadline"}</span>
            <span className="numbered-task-arrow" aria-hidden="true">↗</span>
          </button>)}</div>
          : <div className="section-loading"><EmptyState title="A clear runway." text="No tasks match your current view." /></div>}
    </section>}

    {!isEmployee && <section className="dashboard-section project-hub-section" id="dashboard-project-hub">
      <div className="project-hub-heading reveal-item"><div><span className="boxed-label">02 / WORK THAT ADDS UP</span><h2>Project <em>hub</em></h2>
        <p>Real progress across your authorized workspace.</p></div>
        <button type="button" className="outline-link" onClick={() => onNavigate("Projects")}>View all projects <span aria-hidden="true">↗</span></button></div>
      {dashboardError ? <DashboardFeatureError error={dashboardError} onRetry={onRetry} />
        : !dashboardReady ? <EmptyState title="Loading project progress." text="Getting the latest project totals." />
          : dashboard.projectProgress?.length ? <div className="project-network">
            <svg className="project-network-lines" viewBox="0 0 1000 500" preserveAspectRatio="none" aria-hidden="true">
              <path d="M170 125L500 250L830 125M170 375L500 250L830 375" />
            </svg>
            <div className="project-hub-core"><span>ORBIT</span><b>{dashboard.projectProgress.length}</b><small>active projects</small></div>
            {dashboard.projectProgress.slice(0, 4).map((project, index) => <button type="button"
              className={`project-node project-node-${index} reveal-item`} style={{ "--reveal-delay": `${index * 100}ms` }}
              key={project.id} onClick={() => onNavigate("Projects")}>
              <span className="project-node-meta"><i>{String(index + 1).padStart(2, "0")}</i><b>{project.name}</b><strong>{project.progress}%</strong></span>
              <span className="project-node-track"><i style={{ width: `${project.progress}%` }} /></span>
              <small>{project.completed} of {project.total} tasks complete</small>
            </button>)}
          </div> : <div className="section-loading"><EmptyState title="Projects make the big picture." text="Create a project to bring related tasks together." />
            <button type="button" className="outline-link" onClick={onCreateProject}>Create a project <span aria-hidden="true">+</span></button></div>}
    </section>}

    <section className="dashboard-section radar-priority-section" id="dashboard-radar-priorities">
      <div className="dashboard-section-heading reveal-item"><span className="boxed-label">{isEmployee ? "02 / THE NEXT MOVE" : "03 / SIGNALS THAT NEED YOU"}</span>
        <h2>{isEmployee ? "Your priority" : "Blocker"} <em>{isEmployee ? "tasks" : "radar"}</em></h2>
        <p>{isEmployee ? "A quick route back into your active work." : "Open blockers and assignments that could use a check-in."}</p></div>
      {isEmployee ? <div className="team-priority-list">{priorityTasks.slice(0, 5).map((task, index) =>
        <button type="button" className={`numbered-task-row reveal-item ${index === 0 ? "active" : ""}`} style={{ "--reveal-delay": `${index * 65}ms` }} key={task.id} onClick={() => onOpenTask(task.id)}>
          <span className="numbered-task-index">{String(index + 1).padStart(2, "0")}</span>
          <span className={`priority-mark ${statusClass(task.priority)}`} />
          <span className="numbered-task-copy"><b>{task.title}</b><small>{task.project_name || task.team_name}</small></span>
          <Priority value={task.priority} /><span className={`status-pill ${statusClass(task.viewer_status || task.status)}`}>{task.viewer_status || task.status}</span>
          <span className="numbered-task-arrow" aria-hidden="true">↗</span>
        </button>)}
        {!dashboardReady && <EmptyState title="Loading your tasks." text="Checking your active assignments." />}
        {dashboardReady && !priorityTasks.length && <EmptyState title="No active tasks." text="New assignments will appear here." />}</div>
        : <div className="radar-layout">
          <section className="radar-rows" aria-label="Open blockers">
            <div className="radar-subheading"><div><span className="boxed-label">OPEN BLOCKERS</span><p>Oldest reports first · {dashboard.openBlockers?.length || 0} open</p></div></div>
            {dashboardError ? <DashboardFeatureError error={dashboardError} onRetry={onRetry} />
              : !dashboardReady ? <EmptyState title="Loading blockers." text="Checking your authorized teams." />
                : dashboard.openBlockers?.length ? dashboard.openBlockers.map((blocker, index) => {
                  const isActive = activeRadarId ? activeRadarId === blocker.id : index === 0;
                  return <article className={`radar-numbered-row reveal-item ${isActive ? "active" : ""}`} style={{ "--reveal-delay": `${index * 60}ms` }} key={blocker.id}>
                    <span className="radar-row-number">{String(index + 1).padStart(2, "0")}</span>
                    <div className="radar-row-content">
                      <div className="radar-row-heading"><button type="button" onFocus={() => setActiveRadarId(blocker.id)} onClick={() => { setActiveRadarId(blocker.id); onOpenTask(blocker.task_id); }}>{blocker.task_title}</button>
                        <time dateTime={blocker.raised_at}>{new Date(blocker.raised_at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</time></div>
                      <div className="radar-row-tags"><b>{blocker.employee_name}</b><span>{blocker.reason}</span></div>
                      {blocker.note && <p className="radar-row-note">{blocker.note}</p>}
                      <form className="radar-resolve-form" onSubmit={(event) => handleResolve(event, blocker.id)}>
                        <input aria-label={`Resolution note for ${blocker.task_title}`} maxLength="2000" placeholder="Optional resolution note"
                          value={resolutionNotes[blocker.id] || ""}
                          onChange={(event) => setResolutionNotes((current) => ({ ...current, [blocker.id]: event.target.value }))} />
                        <button className="button button-soft" disabled={busy}>Resolve blocker</button>
                      </form>
                    </div>
                  </article>;
                }) : <EmptyState title="No open blockers." text="New reports from your teams will appear here." />}
          </section>
          <aside className="radar-checkins">
            <div className="radar-subheading"><div><span className="boxed-label">NO RECENT UPDATES</span>
              <p>In progress or not started for {dashboard.noRecentUpdatesDays || 3}+ days · {dashboard.noRecentUpdates?.length || 0}</p></div></div>
            {dashboardError ? <DashboardFeatureError error={dashboardError} onRetry={onRetry} />
              : !dashboardReady ? <EmptyState title="Loading assignment updates." text="Checking employee activity." />
                : dashboard.noRecentUpdates?.length ? dashboard.noRecentUpdates.slice(0, 5).map((assignment, index) =>
                  <button type="button" className="checkin-row reveal-item" style={{ "--reveal-delay": `${index * 60}ms` }}
                    key={`${assignment.task_id}-${assignment.employee_id}`} onClick={() => onOpenTask(assignment.task_id)}>
                    <span className="checkin-avatar">{initials(assignment.employee_name)}</span>
                    <span><b>{assignment.task_title}</b><small>{assignment.employee_name} · {assignment.status}</small></span>
                    <time dateTime={assignment.last_activity_at}>{new Date(assignment.last_activity_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</time>
                  </button>)
                  : <EmptyState title="Your team is moving." text="No eligible assignments have gone quiet." />}
          </aside>
        </div>}
    </section>

    <section className="dashboard-section stats-section" id="dashboard-stats">
      <div className="dashboard-section-heading reveal-item"><span className="boxed-label">{isEmployee ? "03" : "04"} / THE CURRENT PICTURE</span><h2>Key <em>stats</em></h2>
        <p>Live totals from the tasks in your authorized view.</p></div>
      <div className="metric-grid">{cards.map((card, index) => <article className="metric-card reveal-item" style={{ "--reveal-delay": `${index * 80}ms` }} key={card.label}>
        <span className="metric-icon">{card.icon}</span><span className="metric-label">{card.label}</span>
        <strong className="metric-value">{card.value}</strong>
        <span className="metric-foot">{!dashboardReady ? "Updating workspace…" : `${String(index + 1).padStart(2, "0")} / LIVE`}</span>
      </article>)}</div>
    </section>

    <section className="dashboard-section journey-section" id="dashboard-journey">
      <div className="dashboard-section-heading centered reveal-item"><span className="boxed-label">{isEmployee ? "04" : "05"} / HOW WORK MOVES</span>
        <h2>The task <em>journey</em></h2><p>Each step reflects the real workflow and current task counts.</p></div>
      <div className="journey-layout">
        <div className="journey-console" aria-live="polite">
          <span className="journey-console-label">CURRENT STEP</span>
          <strong>{String(activeJourneyStep + 1).padStart(2, "0")}</strong>
          <h3>{journeySteps[activeJourneyStep]?.status}</h3>
          <div className="journey-console-count"><b>{journeySteps[activeJourneyStep]?.count}</b><span>tasks in this step</span></div>
          <div className="journey-ticks" aria-hidden="true">{journeySteps.map((step, index) => <i className={index === activeJourneyStep ? "active" : ""} key={step.status} />)}</div>
        </div>
        <div className="journey-step-list">
          {journeySteps.map((step, index) => <article className={`journey-step-anchor ${index === activeJourneyStep ? "active" : ""}`} data-step-index={index} key={step.status}>
            <span className="journey-step-number">{String(index + 1).padStart(2, "0")}</span>
            <div><span className={`status-pill ${statusClass(step.status)}`}>{step.status}</span>
              <p>{step.status === "To Do" ? "Ready when you are." : step.status === "In Progress" ? "Work is moving forward." : step.status === "In Review" ? "Waiting for a Team Lead review." : step.status === "Changes Requested" ? "Feedback is ready for the next iteration." : step.status === "Approved" ? "Approved and moving to completion." : "Work is complete."}</p></div>
            <strong>{step.count}</strong>
            <span className="journey-step-tick" aria-hidden="true" />
          </article>)}
        </div>
      </div>
    </section>

    <section className="dashboard-section activity-section" id="dashboard-activity">
      <div className="dashboard-section-heading reveal-item"><span className="boxed-label">{isEmployee ? "05" : "06"} / WHAT CHANGED</span>
        <h2>Recent <em>activity</em></h2><p>Updates from the work you can access.</p>
        <button type="button" className="outline-link" onClick={onOpenNotifications}>All notifications <span aria-hidden="true">↗</span></button></div>
      <div className="activity-split reveal-item">
        <div className="activity-select-list" role="list" aria-label="Recent notifications">
          {!dashboardReady ? <EmptyState title="Loading recent updates." text="Checking for new activity." />
            : notifications.slice(0, 6).map((item, index) => <button type="button" role="listitem"
              className={`activity-select-row ${selectedActivity?.id === item.id ? "active" : ""} ${item.read_at ? "read" : ""}`}
              style={{ "--reveal-delay": `${index * 55}ms` }} key={item.id} onClick={() => handleNotification(item)}>
              <span className={`notification-icon ${item.kind}`}>{item.kind === "approved" ? "✓" : item.kind === "review" ? "◷" : "↗"}</span>
              <span className="activity-message"><b>{item.message}</b><small>{new Date(item.created_at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</small></span>
              {!item.read_at && <i className="activity-unread" />}
              <span className="activity-arrow" aria-hidden="true">↗</span>
            </button>)}
          {dashboardReady && !notifications.length && <EmptyState title="All caught up." text="Updates about your work will appear here." />}
        </div>
        <aside className="activity-detail" aria-live="polite">
          {selectedActivity ? <>
            <span className="boxed-label">SELECTED UPDATE</span>
            <span className={`notification-icon ${selectedActivity.kind}`}>{selectedActivity.kind === "approved" ? "✓" : selectedActivity.kind === "review" ? "◷" : "↗"}</span>
            <h3>{selectedActivity.message}</h3>
            <p>{new Date(selectedActivity.created_at).toLocaleString(undefined, { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" })}</p>
            <span className={`activity-read-state ${selectedActivity.read_at ? "is-read" : ""}`}>{selectedActivity.read_at ? "Read" : "Unread"}</span>
            {selectedActivity.task_id && <button type="button" className="outline-link" onClick={() => onOpenTask(selectedActivity.task_id)}>Open related task <span aria-hidden="true">↗</span></button>}
          </> : <EmptyState title={dashboardReady ? "No recent activity." : "Loading activity."} text="When work changes, its updates will appear here." />}
        </aside>
      </div>
    </section>

    <section className="dashboard-closing" id="dashboard-closing">
      <span className="boxed-label">{isEmployee ? "06" : "07"} / KEEP MOVING</span>
      <h2>Make the next step <em>count.</em></h2>
      <p>{isEmployee ? "Your task list is ready when you are." : "Open the task workspace to see the details behind the signal."}</p>
      <button type="button" className="button button-primary closing-action" onClick={() => onNavigate(taskPage)}>View tasks <span aria-hidden="true">↗</span></button>
    </section>
    <footer className="dashboard-footer">
      <button type="button" className="footer-brand" onClick={() => onNavigate("Overview")}><span className="brand-mark" aria-hidden="true">o</span><span>orbit<span>.</span></span></button>
      <span className="footer-note">Work, in clear orbit.</span>
    </footer>
  </div>;
}

function DashboardFeatureError({ error, onRetry }) {
  return <div className="dashboard-feature-error" role="alert"><span>{error}</span><button type="button" onClick={onRetry}>Try again</button></div>;
}

function TaskPage({ user, tasks, projects, employees, filters, setFilters, view, setView, onOpenTask, onCreate, onCreateFromBrief }) {
  const [search, setSearch] = useState("");
  const [activeSection, setActiveSection] = useState("workspace");
  const sectionRefs = useRef({});
  const isEmployee = user.role === "employee";
  const views = isEmployee ? ["Table", "Board", "Calendar", "List", "My Tasks"] : ["Table", "Board", "Calendar", "List"];
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const visibleTasks = normalizedSearch ? tasks.filter((task) => [
    task.title, task.description, task.project_name, task.team_name,
    ...(task.assignees || []).map((assignee) => assignee.name),
  ].filter(Boolean).join(" ").toLocaleLowerCase().includes(normalizedSearch)) : tasks;
  const clearFilters = () => {
    setSearch("");
    setFilters({ employeeId: "", projectId: "", status: "", priority: "", deadline: "" });
  };
  const taskSections = [
    { id: "workspace", label: "Workspace" },
    { id: "filters", label: "Filters" },
    { id: "tasks", label: "Tasks" },
  ];
  useEffect(() => {
    let frame = 0;
    const updateActiveSection = () => {
      frame = 0;
      const current = taskSections.reduce((active, section) => {
        const element = sectionRefs.current[section.id];
        return element && element.getBoundingClientRect().top <= 180 ? section.id : active;
      }, taskSections[0].id);
      setActiveSection(current);
    };
    const scheduleUpdate = () => {
      if (!frame) frame = window.requestAnimationFrame(updateActiveSection);
    };
    updateActiveSection();
    window.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("resize", scheduleUpdate);
    return () => {
      window.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);
  const jumpToSection = (section) => {
    const target = sectionRefs.current[section];
    if (!target) return;
    target.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      block: "start",
    });
  };
  return <div className="tasks-page">
    <div ref={(element) => { sectionRefs.current.workspace = element; }} className="page-title-row tasks-title-row"><div><div className="eyebrow">{isEmployee ? "PERSONAL WORKSPACE" : "TEAM WORKSPACE"}</div><h1>{isEmployee ? "My Tasks" : "Tasks"}</h1>
      <p>{isEmployee ? "Everything on your plate, all in one place." : "One shared view of the work your team is moving forward."}</p></div>
      <div className="tasks-title-actions"><span className="tasks-title-count">{tasks.length} {tasks.length === 1 ? "task" : "tasks"}</span>
        {!isEmployee && <><button className="button button-soft" onClick={onCreateFromBrief}>Create from brief</button>
          <button className="button button-primary" onClick={onCreate}><span>+</span> Create task</button></>}</div></div>
    <nav className="tasks-section-nav" aria-label="Task page sections">
      <span className="tasks-section-nav-label">JUMP TO</span>
      {taskSections.map((section, index) => <button key={section.id} type="button"
        className={activeSection === section.id ? "active" : ""}
        aria-current={activeSection === section.id ? "location" : undefined}
        onClick={() => jumpToSection(section.id)}>
        <span className="tasks-section-step" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>{section.label}
      </button>)}
      <span className="tasks-section-nav-trail" aria-hidden="true" />
    </nav>
    <div ref={(element) => { sectionRefs.current.filters = element; }} className="task-controls">
      <label className="task-search"><span aria-hidden="true">⌕</span><input type="search" aria-label="Search tasks" placeholder="Search task name, project, or assignee…" value={search} onChange={(event) => setSearch(event.target.value)} />
        {search && <button type="button" onClick={() => setSearch("")} aria-label="Clear task search">×</button>}</label>
      {!isEmployee && <FilterBar filters={filters} setFilters={setFilters} employees={employees} projects={projects} customDropdowns />}
    </div>
    <section ref={(element) => { sectionRefs.current.tasks = element; }} className="tasks-view-section" aria-label="Task results">
      <div className="view-tabs" role="group" aria-label="Task views">{views.map((item) => <button type="button" key={item} className={view === item ? "selected" : ""}
        aria-pressed={view === item} onClick={() => setView(item)}><ViewIcon name={item} />{item}</button>)}
        <span className="view-count" aria-live="polite">{visibleTasks.length}{search ? ` of ${tasks.length}` : ""} tasks</span>
        <button type="button" className="filter-reset" onClick={clearFilters}>Clear filters</button></div>
      {view === "Table" && <TaskTable tasks={visibleTasks} user={user} onOpenTask={onOpenTask} />}
      {view === "Board" && <Kanban tasks={visibleTasks} user={user} onOpenTask={onOpenTask} />}
      {view === "Calendar" && <Calendar tasks={visibleTasks} user={user} onOpenTask={onOpenTask} />}
      {view === "List" && <TaskList tasks={visibleTasks} user={user} onOpenTask={onOpenTask} />}
      {view === "My Tasks" && <TaskTable tasks={visibleTasks} user={user} onOpenTask={onOpenTask} />}
    </section>
  </div>;
}

function FilterBar({ filters, setFilters, employees, projects, compact = false, customDropdowns = false }) {
  const change = (key, value) => setFilters({ ...filters, [key]: value });
  const controls = [
    ...(employees.length ? [{ key: "employeeId", label: "Employee", emptyLabel: "All employees", options: employees.map((employee) => ({ value: employee.id, label: employee.name })) }] : []),
    { key: "projectId", label: "Project", emptyLabel: "All projects", options: projects.map((project) => ({ value: project.id, label: project.name })) },
    { key: "status", label: "Status", emptyLabel: "All statuses", options: statusNames.map((status) => ({ value: status, label: status })) },
    { key: "priority", label: "Priority", emptyLabel: "All priorities", options: priorities.map((priority) => ({ value: priority, label: priority })) },
    { key: "deadline", label: "Deadline", emptyLabel: "Any deadline", options: [{ value: "today", label: "Due today" }, { value: "overdue", label: "Overdue" }] },
  ];
  return <div className={`filter-bar ${compact ? "filter-compact" : ""} ${customDropdowns ? "filter-bar-polished" : ""}`}>
    <span className="filter-label"><span>☷</span> Filters</span>
    {customDropdowns ? controls.map((control) => <FilterPopover key={control.key} label={control.label} emptyLabel={control.emptyLabel}
      value={filters[control.key]} options={control.options} onChange={(value) => change(control.key, value)} />)
      : <>
        {employees.length > 0 && <select aria-label="Filter by employee" value={filters.employeeId} onChange={(e) => change("employeeId", e.target.value)}><option value="">All employees</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}</select>}
        <select aria-label="Filter by project" value={filters.projectId} onChange={(e) => change("projectId", e.target.value)}><option value="">All projects</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select>
        <select aria-label="Filter by status" value={filters.status} onChange={(e) => change("status", e.target.value)}><option value="">All statuses</option>{statusNames.map((status) => <option key={status}>{status}</option>)}</select>
        <select aria-label="Filter by priority" value={filters.priority} onChange={(e) => change("priority", e.target.value)}><option value="">All priorities</option>{priorities.map((priority) => <option key={priority}>{priority}</option>)}</select>
        <select aria-label="Filter by deadline" value={filters.deadline} onChange={(e) => change("deadline", e.target.value)}><option value="">Any deadline</option><option value="today">Due today</option><option value="overdue">Overdue</option></select>
      </>}
  </div>;
}

function FilterPopover({ label, emptyLabel, value, options, onChange }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const menuId = useId();
  const menuOptions = [{ value: "", label: emptyLabel }, ...options];
  const selected = menuOptions.find((option) => option.value === value) || menuOptions[0];

  useEffect(() => {
    if (!open) return undefined;
    const closeOutside = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    const closeOnFocusOutside = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOnFocusOutside);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOnFocusOutside);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector('[aria-checked="true"]')?.focus();
  }, [open]);

  const focusOption = (index) => {
    const items = menuRef.current?.querySelectorAll('[role="menuitemradio"]');
    if (items?.length) items[(index + items.length) % items.length].focus();
  };
  const handleTriggerKeyDown = (event) => {
    if (open && event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
    } else if (event.key === "ArrowDown" && !open) {
      event.preventDefault();
      setOpen(true);
    } else if (event.key === "ArrowUp" && !open) {
      event.preventDefault();
      setOpen(true);
    } else if (open && event.key === "ArrowDown") {
      event.preventDefault();
      focusOption(0);
    } else if (open && event.key === "ArrowUp") {
      event.preventDefault();
      focusOption(menuOptions.length - 1);
    }
  };
  const handleMenuKeyDown = (event) => {
    const index = Number(event.currentTarget.dataset.index);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      focusOption(index + (event.key === "ArrowDown" ? 1 : -1));
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      focusOption(event.key === "Home" ? 0 : menuOptions.length - 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    }
  };
  const choose = (nextValue) => {
    onChange(nextValue);
    setOpen(false);
    triggerRef.current?.focus();
  };

  return <div ref={rootRef} className={`filter-popover ${open ? "open" : ""}`}>
    <button ref={triggerRef} type="button" className={`filter-popover-trigger ${value ? "has-value" : ""}`}
      aria-label={`${label}: ${selected.label}`} aria-haspopup="menu" aria-expanded={open} aria-controls={menuId}
      onClick={() => setOpen((current) => !current)} onKeyDown={handleTriggerKeyDown}>
      <span className="filter-popover-label">{label}</span><span className="filter-popover-value">{selected.label}</span><span className="filter-popover-chevron" aria-hidden="true">⌄</span>
    </button>
    <div ref={menuRef} id={menuId} className="filter-popover-menu" role="menu" aria-label={`${label} filter options`} aria-hidden={!open}>
      {menuOptions.map((option, index) => <button key={`${option.value}-${option.label}`} type="button" role="menuitemradio"
        data-index={index} aria-checked={option.value === value} tabIndex={open ? 0 : -1}
        className={option.value === value ? "selected" : ""} onClick={() => choose(option.value)} onKeyDown={handleMenuKeyDown}>
        <span>{option.label}</span><span className="filter-option-check" aria-hidden="true">{option.value === value ? "✓" : ""}</span>
      </button>)}
    </div>
  </div>;
}

function TaskTable({ tasks, user, onOpenTask }) {
  return <div className="table-wrap"><table className="task-table"><thead><tr><th>TASK</th><th>ASSIGNEE</th><th>PROJECT</th><th>PRIORITY</th><th>STATUS</th><th>DUE DATE</th><th>PROGRESS</th></tr></thead>
    <tbody>{tasks.map((task, index) => <tr key={task.id} style={{ "--task-stagger": `${Math.min(index, 8) * 35}ms` }} onClick={() => onOpenTask(task.id)}><td><span className="task-title-cell"><span className="task-checkbox">{task.status === "Completed" ? "✓" : ""}</span><button type="button" className="task-row-title" onClick={(event) => { event.stopPropagation(); onOpenTask(task.id); }}>{task.parent_task_id && <span className="subtask-indent">↳</span>}{task.title}</button></span>{task.parent_task_id && <small className="subtask-label">Subtask</small>}</td>
      <td><span className="assignee-stack">{task.assignees.slice(0, 3).map((assignee) => <span className="avatar avatar-tiny" key={assignee.id} title={assignee.name}>{initials(assignee.name)}</span>)}{task.assignees.length > 3 && <span className="avatar avatar-tiny avatar-more">+{task.assignees.length - 3}</span>}</span><small className="assignee-names">{task.assignees.map((item) => item.name.split(" ")[0]).join(", ")}</small></td>
      <td><span className="project-cell"><i />{task.project_name || task.team_name}</span></td><td><Priority value={task.priority} /></td>
      <td><span className={`status-pill ${statusClass(user.role === "employee" ? task.viewer_status : task.status)}`}>{user.role === "employee" ? task.viewer_status : task.status}</span></td>
      <td><span className={task.deadline && task.deadline < new Date().toISOString().slice(0, 10) && task.status !== "Completed" ? "text-red" : ""}>{dateLabel(task.deadline)}</span></td>
      <td><div className="table-progress"><div className="progress-track"><span style={{ width: `${task.progress}%` }} /></div><small>{task.progress}%</small></div></td></tr>)}</tbody>
  </table>{!tasks.length && <EmptyState title="No tasks in view." text="Try changing your filters or add a new task." />}</div>;
}

function Kanban({ tasks, user, onOpenTask }) {
  const columns = statusNames;
  return <div className="kanban-board">{columns.map((status) => {
    const columnTasks = tasks.filter((task) => (user.role === "employee" ? task.viewer_status : task.status) === status);
    return <section className="kanban-column" key={status}><div className="kanban-heading"><span className={`status-dot ${statusClass(status)}`} /><b>{status}</b><span>{columnTasks.length}</span></div>
      {columnTasks.map((task, index) => <button className="kanban-card" style={{ "--task-stagger": `${Math.min(index, 8) * 35}ms` }} key={task.id} onClick={() => onOpenTask(task.id)}><div className="kanban-card-top"><Priority value={task.priority} /><span className={`status-pill ${statusClass(user.role === "employee" ? task.viewer_status : task.status)}`}>{user.role === "employee" ? task.viewer_status : task.status}</span></div><b>{task.title}</b><small>{task.project_name || task.team_name}</small>
        <div className="kanban-progress"><span className="progress-track"><i style={{ width: `${task.progress}%` }} /></span><small>{task.progress}%</small></div>
        <div className="kanban-card-foot"><span>{dateLabel(task.deadline)}</span><span className="avatar avatar-tiny">{initials(task.assignees[0]?.name)}</span></div></button>)}
      {!columnTasks.length && <div className="kanban-empty">No tasks</div>}
    </section>;
  })}</div>;
}

function Calendar({ tasks, onOpenTask }) {
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const calendar = useMemo(() => {
    const offset = new Date(month.getFullYear(), month.getMonth(), 1).getDay();
    const dayCount = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const cells = Math.ceil((offset + dayCount) / 7) * 7;
    return Array.from({ length: cells }, (_, index) => {
      const day = index - offset + 1;
      const inMonth = day > 0 && day <= dayCount;
      const date = inMonth ? new Date(month.getFullYear(), month.getMonth(), day) : null;
      const key = date ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}` : "";
      return { key, day: inMonth ? day : null, inMonth };
    });
  }, [month]);
  const tasksByDate = useMemo(() => tasks.reduce((grouped, task) => {
    if (!task.deadline) return grouped;
    grouped[task.deadline] = [...(grouped[task.deadline] || []), task];
    return grouped;
  }, {}), [tasks]);
  const shiftMonth = (amount) => setMonth((current) => new Date(current.getFullYear(), current.getMonth() + amount, 1));
  const unscheduled = tasks.filter((task) => !task.deadline);
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  return <div className="calendar-view"><div className="calendar-header"><div><h2>Task calendar</h2><p>Deadlines across your workspace</p></div>
    <div className="calendar-controls"><button className="icon-button" onClick={() => shiftMonth(-1)} aria-label="Previous month">‹</button>
      <span className="calendar-month">{month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</span>
      <button className="icon-button" onClick={() => shiftMonth(1)} aria-label="Next month">›</button></div></div>
    <div className="calendar-grid-wrap"><div className="calendar-grid">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => <div className="calendar-weekday" key={day}>{day}</div>)}
      {calendar.map((cell, index) => <div className={`calendar-cell ${cell.inMonth ? "" : "outside-month"}`} key={cell.key || `outside-${index}`}>
        <span className={cell.key === todayKey ? "calendar-today" : ""}>{cell.day || ""}</span>
        {(tasksByDate[cell.key] || []).slice(0, 3).map((task, taskIndex) => <button key={task.id} style={{ "--task-stagger": `${taskIndex * 35}ms` }} className="calendar-task-chip" title={task.title} onClick={() => onOpenTask(task.id)}>
          <i className={`priority-mark ${statusClass(task.priority)}`} /><b>{task.title}</b>
        </button>)}
        {(tasksByDate[cell.key] || []).length > 3 && <small className="calendar-overflow">+{tasksByDate[cell.key].length - 3} more</small>}
      </div>)}</div></div>
    {unscheduled.length > 0 && <div className="unscheduled-tasks"><b>No deadline</b>{unscheduled.map((task) => <button key={task.id} onClick={() => onOpenTask(task.id)}>{task.title}</button>)}</div>}
    {!tasks.length && <EmptyState title="Nothing scheduled." text="Tasks with deadlines will show up here." />}</div>;
}

function TaskList({ tasks, user, onOpenTask }) {
  return <div className="list-view">{tasks.map((task, index) => <button className="list-task" style={{ "--task-stagger": `${Math.min(index, 8) * 35}ms` }} key={task.id} onClick={() => onOpenTask(task.id)}><span className={`priority-mark ${statusClass(task.priority)}`} /><span className="list-task-main"><b>{task.title}</b><small>{task.description || task.project_name || task.team_name}</small><span className="progress-track"><i style={{ width: `${task.progress}%` }} /></span></span><Priority value={task.priority} /><span className={`status-pill ${statusClass(user.role === "employee" ? task.viewer_status : task.status)}`}>{user.role === "employee" ? task.viewer_status : task.status}</span><span className="list-date">{dateLabel(task.deadline)}</span></button>)}
    {!tasks.length && <EmptyState title="Nothing here yet." text="Tasks appear here as soon as they're assigned." />}</div>;
}

function ProjectsPage({ projects, tasks, busy, onOpenTask, onCreate, onDelete }) {
  return <div><div className="page-title-row"><div><div className="eyebrow">TEAM WORK</div><h1>Projects</h1><p>Group tasks around the outcomes your team is driving.</p></div>
    <button className="button button-primary" onClick={onCreate}><span>+</span> New project</button></div>
    <div className="projects-grid">{projects.map((project, index) => <article className="project-card" key={project.id}><div className={`project-symbol symbol-${index % 4}`}>{project.name.slice(0, 1)}</div><span className="project-state"><i /> Active</span><h2>{project.name}</h2><p>{project.description || "A shared project space for your team's work."}</p>
      <div className="project-card-progress"><div><span>Progress</span><b>{project.progress}%</b></div><div className="progress-track"><i style={{ width: `${project.progress}%` }} /></div></div>
      <div className="project-card-foot"><span>{project.task_count} tasks</span><button type="button" className="project-delete-button"
        disabled={busy || Number(project.task_count) > 0}
        title={Number(project.task_count) > 0 ? "Projects with tasks cannot be deleted." : "Delete this project"}
        aria-label={`Delete project ${project.name}`}
        onClick={() => onDelete(project)}>Delete</button>
        <button type="button" onClick={() => { const task = tasks.find((item) => item.project_id === project.id); if (task) onOpenTask(task.id); }}>Open tasks <span>→</span></button></div></article>)}
      {!projects.length && <EmptyState title="A project gives work direction." text="Create a project to bring related tasks together." />}</div></div>;
}

function TeamPage({ organization, dashboard }) {
  return <div><div className="page-title-row"><div><div className="eyebrow">PEOPLE & CAPACITY</div><h1>Your team</h1><p>See who's working on what and how work is progressing.</p></div></div>
    <div className="team-summary"><div className="team-summary-icon">♧</div><div><b>{organization.employees.length} teammates</b><span>In your authorized teams</span></div><div className="team-summary-count">{(dashboard.workload || []).reduce((sum, item) => sum + (item.assigned || 0), 0)}<small> assigned tasks</small></div></div>
    <section className="panel team-panel"><div className="panel-heading"><div><h2>Employee workload</h2><p>Task progress and active assignments</p></div><span className="team-heading-label">TEAM MEMBER</span></div>
      {organization.employees.map((employee) => { const member = dashboard.workload.find((item) => item.id === employee.id) || {};
        return <div className="team-member-row" key={employee.id}><span className="avatar">{initials(employee.name)}</span><div className="team-member-info"><b>{employee.name}</b><small>{employee.email}</small></div><div className="team-member-stat"><b>{member.assigned || 0}</b><small>Assigned</small></div><div className="team-member-stat"><b>{member.in_progress || 0}</b><small>In progress</small></div><div className="team-member-stat"><b>{member.in_review || 0}</b><small>In review</small></div><div className="team-progress"><div className="progress-track"><i style={{ width: `${member.progress || 0}%` }} /></div><small>{member.progress || 0}%</small></div></div>;})}
      {!organization.employees.length && <EmptyState title="No employees yet." text="Ask an Administrator to add team members." />}</section></div>;
}

function OrganizationPage({ organization, onChanged }) {
  const [departmentName, setDepartmentName] = useState("");
  const [teamName, setTeamName] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [leadId, setLeadId] = useState("");
  const [person, setPerson] = useState({ name: "", email: "", password: "", role: "employee", teamId: "" });
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (action) => { setBusy(true); setMessage(""); try { await action(); await onChanged(); setMessage("Saved successfully."); }
    catch (error) { setMessage(error.message); } finally { setBusy(false); } };
  useEffect(() => { if (!departmentId && organization.departments[0]) setDepartmentId(organization.departments[0].id); }, [departmentId, organization.departments]);
  useEffect(() => { if (!leadId && organization.leads[0]) setLeadId(organization.leads[0].id); }, [leadId, organization.leads]);
  useEffect(() => { if (!person.teamId && organization.teams[0]) setPerson((old) => ({ ...old, teamId: organization.teams[0].id })); }, [person.teamId, organization.teams]);
  return <div><div className="page-title-row"><div><div className="eyebrow">ADMINISTRATION</div><h1>Organization</h1><p>Set up departments, teams, and accounts for your workspace.</p></div></div>
    {message && <div className={message.endsWith("successfully.") ? "form-success" : "form-error"}>{message}</div>}
    <div className="organization-grid"><section className="panel org-card"><div className="panel-heading"><div><h2>Departments</h2><p>Organize your workspace</p></div></div>
      <form className="inline-form" onSubmit={(e) => { e.preventDefault(); submit(async () => { await api("/departments", json({ name: departmentName })); setDepartmentName(""); }); }}><input placeholder="Department name" value={departmentName} onChange={(e) => setDepartmentName(e.target.value)} required /><button className="button button-primary" disabled={busy}>Add</button></form>
      <div className="org-list">{organization.departments.map((department) => {
        const hasTeams = organization.teams.some((team) => team.department_id === department.id);
        return <div key={department.id}><span className="org-list-icon">◈</span><b>{department.name}</b>
          <button type="button" className="button button-soft" disabled={busy || hasTeams}
            title={hasTeams ? "Remove the department's teams before deleting it." : "Delete department"}
            onClick={() => {
              if (!window.confirm(`Delete the department "${department.name}"? This cannot be undone.`)) return;
              submit(async () => {
                await api(`/departments/${department.id}`, { method: "DELETE" });
                if (departmentId === department.id) setDepartmentId("");
              });
            }}>Delete</button>
        </div>;
      })}</div></section>
      <section className="panel org-card"><div className="panel-heading"><div><h2>Create a team</h2><p>Assign a Team Lead to a department</p></div></div>
        <form className="stack-form" onSubmit={(e) => { e.preventDefault(); submit(async () => { await api("/teams", json({ name: teamName, departmentId, leadId })); setTeamName(""); }); }}>
          <label>Team name<input value={teamName} onChange={(e) => setTeamName(e.target.value)} placeholder="e.g. Customer Success" required /></label>
          <div className="form-row"><label>Department<select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} required><option value="">Choose department</option>{organization.departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label>Team Lead<select value={leadId} onChange={(e) => setLeadId(e.target.value)} required><option value="">Choose lead</option>{organization.leads.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>
          <button className="button button-primary" disabled={busy || !organization.departments.length || !organization.leads.length}>Create team</button>
        </form></section>
      <section className="panel org-card account-card"><div className="panel-heading"><div><h2>Add an account</h2><p>Provision Team Leads and employees</p></div></div>
        <form className="stack-form" onSubmit={(e) => { e.preventDefault(); submit(async () => { await api("/users", json(person)); setPerson({ name: "", email: "", password: "", role: "employee", teamId: "", reportingLeadId: "" }); }); }}>
          <div className="form-row"><label>Full name<input value={person.name} onChange={(e) => setPerson({ ...person, name: e.target.value })} required /></label><label>Role<select value={person.role} onChange={(e) => setPerson({ ...person, role: e.target.value })}><option value="employee">Employee</option><option value="team_lead">Team Lead</option></select></label></div>
          <div className="form-row"><label>Email<input type="email" value={person.email} onChange={(e) => setPerson({ ...person, email: e.target.value })} required /></label><label>Temporary password<input type="password" minLength="10" value={person.password} onChange={(e) => setPerson({ ...person, password: e.target.value })} required /></label></div>
          <label>Team {person.role === "team_lead" && <span className="muted">(optional)</span>}<select value={person.teamId} onChange={(e) => setPerson({ ...person, teamId: e.target.value, reportingLeadId: "" })}><option value="">Choose a team</option>{organization.teams.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          {person.role === "employee" && <label>Reporting Team Lead<select value={person.reportingLeadId || ""} onChange={(e) => setPerson({ ...person, reportingLeadId: e.target.value })}><option value="">Use team default</option>{organization.teamLeads.filter((lead) => lead.team_id === person.teamId).map((lead) => <option key={lead.id} value={lead.id}>{lead.name}</option>)}</select></label>}
          <button className="button button-primary" disabled={busy || (person.role === "employee" && !organization.teams.length)}>Create account</button></form></section>
      <section className="panel org-card"><div className="panel-heading"><div><h2>Teams & reporting</h2><p>Team Leads and employee memberships</p></div></div>
        <div className="org-list team-org-list">{organization.teams.map((team) => { const leads = organization.teamLeads.filter((item) => item.team_id === team.id);
          return <div key={team.id}><span className="org-list-icon">⌂</span><b>{team.name}</b><small>{team.department_name}</small><span className="team-org-lead">{leads.map((item) => item.name).join(", ") || "No Team Lead"}</span></div>;})}
          {!organization.teams.length && <small className="muted">No teams created yet.</small>}</div></section></div>
    <WorkflowSettings /></div>;
}

const optionalWorkflowRules = [
  { from_status: "In Progress", to_status: "In Progress", actor_role: "employee", label: "Employees can save progress updates while work is in progress." },
  { from_status: "Changes Requested", to_status: "In Review", actor_role: "employee", label: "Employees can resubmit requested changes without an intermediate progress update." },
];

function WorkflowSettings() {
  const [transitions, setTransitions] = useState([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { api("/workflow").then((workflow) => setTransitions(workflow.transitions)).catch((reason) => setMessage(reason.message)).finally(() => setLoaded(true)); }, []);
  const enabled = (rule) => transitions.some((item) => item.from_status === rule.from_status
    && item.to_status === rule.to_status && item.actor_role === rule.actor_role);
  const toggle = async (rule) => {
    const next = enabled(rule) ? transitions.filter((item) => !(item.from_status === rule.from_status
      && item.to_status === rule.to_status && item.actor_role === rule.actor_role)) : [...transitions, {
      from_status: rule.from_status, to_status: rule.to_status, actor_role: rule.actor_role,
    }];
    setBusy(true); setMessage("");
    try {
      const saved = await api("/workflow", { method: "PUT", body: JSON.stringify({ transitions: next }) });
      setTransitions(saved.transitions); setMessage("Workflow updated.");
    } catch (reason) { setMessage(reason.message); }
    finally { setBusy(false); }
  };
  return <section className="panel workflow-settings"><div className="panel-heading"><div><h2>Status workflow</h2><p>Configure optional transitions without bypassing Team Lead review.</p></div><span className="workflow-locked">REVIEW STEPS PROTECTED</span></div>
    <div className="workflow-defaults">{["To Do", "In Progress", "In Review", "Changes Requested", "Approved", "Completed"].map((status, index) =>
      <React.Fragment key={status}><span className={`workflow-status ${statusClass(status)}`}>{status}</span>{index < 5 && <span className="workflow-arrow">→</span>}</React.Fragment>)}</div>
    <div className="workflow-rules">{optionalWorkflowRules.map((rule) => <label className="workflow-rule" key={rule.from_status + rule.to_status}>
      <input type="checkbox" checked={enabled(rule)} disabled={busy || !loaded} onChange={() => toggle(rule)} />
      <span><b>{rule.label}</b><small>{rule.from_status} → {rule.to_status} · Employee</small></span></label>)}</div>
    {message && <small className={message === "Workflow updated." ? "workflow-success" : "workflow-error"}>{message}</small>}
    <small className="workflow-note">Employee submission, Team Lead approval or change requests, and approval before completion remain mandatory.</small>
  </section>;
}

function BriefPlanDialog({ teams, projects, employees, onClose, onSave }) {
  const [teamId, setTeamId] = useState(teams[0]?.id || "");
  const [projectId, setProjectId] = useState("");
  const [brief, setBrief] = useState("");
  const [drafts, setDrafts] = useState([]);
  const [today, setToday] = useState("");
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const controllerRef = useRef(null);
  const dialogRef = useRef(null);
  const closeButtonRef = useRef(null);
  const previousFocusRef = useRef(null);
  const generatedDraftsRef = useRef("[]");
  const generatedBriefRef = useRef("");
  const idempotencyKeyRef = useRef(crypto.randomUUID());
  const teamProjects = projects.filter((project) => project.team_id === teamId);
  const teamEmployees = employees.filter((employee) => employee.team_id === teamId);
  const selectedCount = drafts.filter((draft) => draft.selected).length;
  const hasPlanEdits = drafts.length > 0
    && (JSON.stringify(drafts) !== generatedDraftsRef.current || brief !== generatedBriefRef.current);
  const canDiscard = Boolean(brief.trim() || drafts.length);

  useEffect(() => {
    previousFocusRef.current = document.activeElement;
    closeButtonRef.current?.focus();
    return () => previousFocusRef.current?.focus?.();
  }, []);

  const requestClose = () => {
    if (canDiscard && !window.confirm("Discard this brief and its task plan? Nothing has been saved yet.")) return;
    controllerRef.current?.abort();
    onClose();
  };
  const handleDialogKeyDown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      requestClose();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...(dialogRef.current?.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') || [])];
    if (!focusable.length) {
      event.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  const changeScope = (nextTeamId, nextProjectId) => {
    if (drafts.length && !window.confirm("Changing the team or project discards the current plan preview. Continue?")) return;
    setDrafts([]);
    generatedDraftsRef.current = "[]";
    generatedBriefRef.current = brief;
    setTeamId(nextTeamId);
    setProjectId(nextProjectId);
    setError("");
  };
  const generate = async () => {
    if (hasPlanEdits && !window.confirm("Replace your edited plan with a new AI draft?")) return;
    const controller = new AbortController();
    controllerRef.current?.abort();
    controllerRef.current = controller;
    setGenerating(true);
    setError("");
    try {
      const plan = await api("/brief-plans/generate", {
        method: "POST",
        body: JSON.stringify({ teamId, projectId: projectId || null, brief }),
        signal: controller.signal,
      });
      if (controllerRef.current !== controller) return;
      const nextDrafts = plan.tasks.map((task) => ({
        localId: crypto.randomUUID(),
        selected: true,
        title: task.title,
        description: task.description,
        deliverables: task.deliverables.join("\n"),
        priority: task.priority,
        deadline: task.deadline || "",
        deadlineKind: task.deadlineKind,
        clarifications: task.clarifications,
        dateWarnings: task.dateWarnings,
        subtasks: task.subtasks.map((subtask) => ({ ...subtask, localId: crypto.randomUUID() })),
        assigneeIds: [],
      }));
      setToday(plan.todayInKolkata);
      setDrafts(nextDrafts);
      generatedDraftsRef.current = JSON.stringify(nextDrafts);
      generatedBriefRef.current = brief;
    } catch (reason) {
      if (reason.name === "AbortError") {
        setError("Generation canceled. Your brief is still here.");
      } else {
        setError(reason.message);
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setGenerating(false);
      }
    }
  };
  const cancelGeneration = () => controllerRef.current?.abort();
  const updateDraft = (localId, key, value) => {
    setDrafts((current) => current.map((draft) => draft.localId === localId ? { ...draft, [key]: value } : draft));
  };
  const updateSubtask = (draftId, subtaskId, key, value) => {
    setDrafts((current) => current.map((draft) => draft.localId === draftId ? {
      ...draft,
      subtasks: draft.subtasks.map((subtask) => subtask.localId === subtaskId ? { ...subtask, [key]: value } : subtask),
    } : draft));
  };
  const updateNoteList = (draftId, key, value, maxItems) => {
    updateDraft(draftId, key, value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean).slice(0, maxItems));
  };
  const toggleAssignee = (draft, employeeId) => {
    const assigneeIds = draft.assigneeIds.includes(employeeId)
      ? draft.assigneeIds.filter((id) => id !== employeeId)
      : [...draft.assigneeIds, employeeId];
    updateDraft(draft.localId, "assigneeIds", assigneeIds);
  };
  const addDraft = () => {
    if (drafts.length >= 12) return;
    setDrafts((current) => [...current, {
      localId: crypto.randomUUID(),
      selected: true,
      title: "",
      description: "",
      deliverables: "",
      priority: "Medium",
      deadline: "",
      deadlineKind: "none",
      clarifications: ["Add the task details that are missing from the brief."],
      dateWarnings: [],
      subtasks: [],
      assigneeIds: [],
    }]);
  };
  const addSubtask = (draft) => {
    if (draft.subtasks.length >= 8) return;
    updateDraft(draft.localId, "subtasks", [...draft.subtasks, {
      localId: crypto.randomUUID(), title: "", description: "",
    }]);
  };
  const save = async () => {
    const selectedDrafts = drafts.filter((draft) => draft.selected);
    if (!selectedDrafts.length) {
      setError("Select at least one task to create.");
      return;
    }
    const missingAssignees = selectedDrafts.find((draft) => !draft.assigneeIds.length);
    if (missingAssignees) {
      setError(`Choose at least one assignee for “${missingAssignees.title || "Untitled task"}”.`);
      return;
    }
    setSaving(true);
    setError("");
    const message = await onSave({
      idempotencyKey: idempotencyKeyRef.current,
      teamId,
      projectId: projectId || null,
      tasks: selectedDrafts.map((draft) => ({
        title: draft.title,
        description: draft.description,
        deliverables: draft.deliverables,
        priority: draft.priority,
        deadline: draft.deadline || null,
        assigneeIds: draft.assigneeIds,
        subtasks: draft.subtasks.map(({ title, description }) => ({ title, description })),
        clarifications: draft.clarifications,
        dateWarnings: draft.dateWarnings,
      })),
    });
    if (message) setError(message);
    setSaving(false);
  };
  const onBackdropMouseDown = (event) => {
    if (event.target === event.currentTarget) requestClose();
  };

  return <div className="modal-backdrop brief-plan-backdrop" onMouseDown={onBackdropMouseDown}>
    <section ref={dialogRef} className="modal-card brief-plan-dialog" role="dialog" aria-modal="true"
      aria-labelledby="brief-plan-title" aria-describedby="brief-plan-description" onKeyDown={handleDialogKeyDown}>
      <div className="modal-heading"><div><div className="eyebrow">LOCAL AI · DRAFT ONLY</div><h2 id="brief-plan-title">Create tasks from a brief</h2>
        <p id="brief-plan-description">Review and edit every draft. Nothing is saved until you create the selected tasks.</p></div>
        <button ref={closeButtonRef} type="button" className="icon-button" aria-label="Close brief planner" onClick={requestClose}>×</button></div>
      <div className="brief-plan-body">
        <div className="brief-plan-scope">
          <label>Team<select value={teamId} disabled={generating || saving} onChange={(event) => {
            changeScope(event.target.value, "");
          }} required><option value="">Choose a team</option>{teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>
          <label>Project<select value={projectId} disabled={!teamId || generating || saving} onChange={(event) => {
            changeScope(teamId, event.target.value);
          }}><option value="">No project</option>{teamProjects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
        </div>
        <label className="brief-input-label">Client brief
          <textarea rows="7" maxLength={10000} value={brief} onChange={(event) => setBrief(event.target.value)}
            placeholder="Paste the client brief here. Treat it as source material; the AI will draft a plan for you to review." />
          <small>{brief.length.toLocaleString()} / 10,000 characters · Sent only to your local Ollama server</small>
        </label>
        <div className="brief-plan-generate-row">
          <button type="button" className="button button-primary" disabled={generating || saving || !teamId || brief.trim().length < 20} onClick={generate}>
            {drafts.length ? "Regenerate plan" : "Generate plan"}
          </button>
          {generating && <><span className="brief-generating" role="status">Drafting locally…</span>
            <button type="button" className="button button-soft" onClick={cancelGeneration}>Cancel</button></>}
        </div>
        {error && <div className="form-error brief-plan-error" role="alert">{error}</div>}
        {drafts.length > 0 && <section className="brief-plan-preview" aria-label="Editable task plan preview">
          <div className="brief-preview-heading"><div><span className="boxed-label">REVIEW BEFORE SAVING</span>
            <h3>Draft task plan</h3><p>{selectedCount} of {drafts.length} tasks selected{today ? ` · Today in Asia/Kolkata: ${today}` : ""}</p></div>
            <button type="button" className="button button-soft" disabled={drafts.length >= 12} onClick={addDraft}>+ Add task</button></div>
          <p className="brief-assignee-hint">Choose assignees yourself. Subtasks inherit the assignees selected for their parent task.</p>
          <div className="brief-draft-list">
            {drafts.map((draft, index) => {
              const isPast = Boolean(draft.deadline && today && draft.deadline < today);
              const deadlineLabel = !draft.deadline ? "No date"
                : draft.deadlineKind === "stated" ? "Stated date"
                  : draft.deadlineKind === "edited" ? "Edited by you" : "Suggested";
              return <article className={`brief-draft-card ${draft.selected ? "" : "not-selected"}`} key={draft.localId}>
                <div className="brief-draft-card-head">
                  <label className="brief-draft-select"><input type="checkbox" checked={draft.selected}
                    onChange={(event) => updateDraft(draft.localId, "selected", event.target.checked)} />
                    <span>Task {String(index + 1).padStart(2, "0")}</span></label>
                  <button type="button" className="brief-remove-button" aria-label={`Remove task ${index + 1}`}
                    onClick={() => setDrafts((current) => current.filter((item) => item.localId !== draft.localId))}>Remove</button>
                </div>
                <div className="brief-draft-fields">
                  <label>Title<input maxLength={160} value={draft.title} onChange={(event) => updateDraft(draft.localId, "title", event.target.value)} /></label>
                  <label>Description<textarea rows="3" maxLength={4000} value={draft.description}
                    onChange={(event) => updateDraft(draft.localId, "description", event.target.value)} /></label>
                  <label>Deliverables<textarea rows="2" maxLength={5000} value={draft.deliverables}
                    onChange={(event) => updateDraft(draft.localId, "deliverables", event.target.value)} placeholder="One deliverable per line" /></label>
                  <div className="brief-plan-scope">
                    <label>Priority<select value={draft.priority} onChange={(event) => updateDraft(draft.localId, "priority", event.target.value)}>
                      {priorities.map((priority) => <option key={priority}>{priority}</option>)}</select></label>
                    <label>Deadline
                      <span className="brief-date-field"><input type="date" value={draft.deadline} onChange={(event) => {
                        const deadline = event.target.value;
                        setDrafts((current) => current.map((item) => item.localId === draft.localId ? {
                          ...item,
                          deadline,
                          deadlineKind: deadline ? "edited" : "none",
                          dateWarnings: item.dateWarnings.filter((warning) => warning !== "This deadline is in the past in Asia/Kolkata."),
                        } : item));
                      }} />
                        <small>{deadlineLabel}</small></span></label>
                  </div>
                  {isPast && <p className="brief-date-warning" role="status">This date is in the past in Asia/Kolkata. Confirm or change it before saving.</p>}
                  {draft.dateWarnings.length > 0 && <label className="brief-note-editor">Date warnings
                    <textarea rows={Math.min(4, draft.dateWarnings.length)} value={draft.dateWarnings.join("\n")}
                      onChange={(event) => updateNoteList(draft.localId, "dateWarnings", event.target.value, 5)} />
                    <small>Edit or remove notes after reviewing the dates.</small></label>}
                  {draft.clarifications.length > 0 && <label className="brief-note-editor">Needs clarification
                    <textarea rows={Math.min(4, draft.clarifications.length)} value={draft.clarifications.join("\n")}
                      onChange={(event) => updateNoteList(draft.localId, "clarifications", event.target.value, 8)} />
                    <small>Keep unresolved questions visible in the task description.</small></label>}
                  <div className="brief-subtasks">
                    <div className="brief-subtasks-head"><b>Subtasks</b><button type="button" className="text-link" disabled={draft.subtasks.length >= 8} onClick={() => addSubtask(draft)}>+ Add subtask</button></div>
                    {draft.subtasks.map((subtask, subtaskIndex) => <div className="brief-subtask-editor" key={subtask.localId}>
                      <label>Subtask {subtaskIndex + 1}<input maxLength={160} value={subtask.title}
                        onChange={(event) => updateSubtask(draft.localId, subtask.localId, "title", event.target.value)} /></label>
                      <label>Description<textarea rows="2" maxLength={2000} value={subtask.description}
                        onChange={(event) => updateSubtask(draft.localId, subtask.localId, "description", event.target.value)} /></label>
                      <button type="button" className="brief-remove-button" aria-label={`Remove subtask ${subtaskIndex + 1}`}
                        onClick={() => updateDraft(draft.localId, "subtasks", draft.subtasks.filter((item) => item.localId !== subtask.localId))}>Remove subtask</button>
                    </div>)}
                  </div>
                  <fieldset className="brief-assignee-list"><legend>Assignees <span>(required for selected tasks)</span></legend>
                    {teamEmployees.map((employee) => <label key={employee.id}><input type="checkbox" checked={draft.assigneeIds.includes(employee.id)}
                      onChange={() => toggleAssignee(draft, employee.id)} /><span>{employee.name}</span></label>)}
                    {!teamEmployees.length && <small className="muted">No employees are available in this team.</small>}
                  </fieldset>
                </div>
              </article>;
            })}
          </div>
        </section>}
      </div>
      <div className="modal-actions brief-plan-actions">
        <button type="button" className="button button-soft" disabled={saving} onClick={requestClose}>Cancel</button>
        <button type="button" className="button button-primary" disabled={saving || generating || !selectedCount}
          onClick={save}>{saving ? "Creating tasks…" : `Create ${selectedCount || ""} task${selectedCount === 1 ? "" : "s"}`}</button>
      </div>
    </section>
  </div>;
}

function TaskForm({ user, projects, organization, tasks, onClose, onSave, busy }) {
  const teams = organization.teams;
  const [teamId, setTeamId] = useState(teams[0]?.id || "");
  const [values, setValues] = useState({ title: "", description: "", deliverables: "", priority: "Medium", startDate: new Date().toISOString().slice(0, 10), deadline: "", estimatedHours: "", projectId: "", assigneeIds: [], parentTaskId: "" });
  const teamProjects = projects.filter((project) => project.team_id === teamId);
  const employees = organization.employees.filter((employee) => employee.team_id === teamId);
  const set = (key, value) => setValues((old) => ({ ...old, [key]: value }));
  const toggleEmployee = (employeeId) => set("assigneeIds", values.assigneeIds.includes(employeeId) ? values.assigneeIds.filter((id) => id !== employeeId) : [...values.assigneeIds, employeeId]);
  return <Modal title="Create a task" subtitle="Give your team a clear next step." onClose={onClose}>
    <form className="stack-form modal-form" onSubmit={(e) => { e.preventDefault(); onSave({ ...values, teamId, estimatedHours: Number(values.estimatedHours || 0), projectId: values.projectId || null, parentTaskId: values.parentTaskId || null }); }}>
      <label>Task name<input autoFocus placeholder="What needs to get done?" value={values.title} onChange={(e) => set("title", e.target.value)} required /></label>
      <label>Description<textarea rows="3" placeholder="Add context and instructions…" value={values.description} onChange={(e) => set("description", e.target.value)} /></label>
      <label>Deliverables<textarea rows="2" placeholder="What should be delivered?" value={values.deliverables} onChange={(e) => set("deliverables", e.target.value)} /></label>
      <div className="form-row"><label>Team<select value={teamId} onChange={(e) => { setTeamId(e.target.value); set("assigneeIds", []); set("projectId", ""); }} required>{teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>
        <label>Project<select value={values.projectId} onChange={(e) => set("projectId", e.target.value)}><option value="">No project</option>{teamProjects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label></div>
      <div className="form-row three-cols"><label>Priority<select value={values.priority} onChange={(e) => set("priority", e.target.value)}>{priorities.map((priority) => <option key={priority}>{priority}</option>)}</select></label>
        <label>Start date<input type="date" value={values.startDate} onChange={(e) => set("startDate", e.target.value)} /></label>
        <label>Deadline<input type="date" value={values.deadline} onChange={(e) => set("deadline", e.target.value)} /></label></div>
      <label>Estimated hours<input type="number" min="0" max="10000" step=".5" placeholder="e.g. 4" value={values.estimatedHours} onChange={(e) => set("estimatedHours", e.target.value)} /></label>
      {tasks.length > 0 && <label>Parent task <select value={values.parentTaskId} onChange={(e) => set("parentTaskId", e.target.value)}><option value="">No parent task</option>{tasks.filter((task) => task.team_id === teamId && !task.parent_task_id).map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}</select></label>}
      <fieldset className="assignee-select"><legend>Assign to <span>({values.assigneeIds.length} selected)</span></legend>
        {employees.map((employee) => <label key={employee.id}><input type="checkbox" checked={values.assigneeIds.includes(employee.id)} onChange={() => toggleEmployee(employee.id)} /><span className="avatar avatar-tiny">{initials(employee.name)}</span><span>{employee.name}</span></label>)}
        {!employees.length && <small className="muted">Add employees to this team before assigning tasks.</small>}</fieldset>
      <div className="modal-actions"><button type="button" className="button button-soft" onClick={onClose}>Cancel</button><button className="button button-primary" disabled={busy || !values.assigneeIds.length || !teams.length}>{busy ? "Creating…" : "Create task"}</button></div>
    </form>
  </Modal>;
}

function ProjectForm({ organization, onClose, onSave, busy }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [teamId, setTeamId] = useState(organization.teams[0]?.id || "");
  return <Modal title="Create a project" subtitle="Bring a set of related tasks together." onClose={onClose}>
    <form className="stack-form modal-form" onSubmit={(e) => { e.preventDefault(); onSave({ name, description, teamId }); }}>
      <label>Project name<input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Customer onboarding" required /></label>
      <label>Description<textarea rows="3" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What's the outcome?" /></label>
      <label>Team<select value={teamId} onChange={(e) => setTeamId(e.target.value)} required>{organization.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>
      <div className="modal-actions"><button type="button" className="button button-soft" onClick={onClose}>Cancel</button><button className="button button-primary" disabled={busy || !organization.teams.length}>{busy ? "Creating…" : "Create project"}</button></div></form>
  </Modal>;
}

function TaskDrawer({ task, user, employees, onClose, onAction, busy }) {
  const [comment, setComment] = useState("");
  const [progress, setProgress] = useState(task.assignees.find((person) => person.id === user.id)?.progress || 0);
  const [reviewEmployee, setReviewEmployee] = useState(task.assignees.find((person) => person.status === "In Review")?.id || "");
  const [assigneeIds, setAssigneeIds] = useState(task.assignees.map((person) => person.id));
  const [feedback, setFeedback] = useState("");
  const [minutes, setMinutes] = useState("");
  const [files, setFiles] = useState([]);
  const [blockerReason, setBlockerReason] = useState("Unclear brief");
  const [blockerNote, setBlockerNote] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const employee = user.role === "employee";
  const drawerRef = useRef(null);
  const closeButtonRef = useRef(null);
  const discardDialogRef = useRef(null);
  const focusBeforeDiscardRef = useRef(null);
  const previousFocusRef = useRef(null);
  const initialProgress = task.assignees.find((person) => person.id === user.id)?.progress || 0;
  const initialReviewEmployee = task.assignees.find((person) => person.status === "In Review")?.id || "";
  const initialAssigneeIds = task.assignees.map((person) => person.id).sort();
  const myStatus = task.assignees.find((person) => person.id === user.id)?.status;
  const myOpenBlocker = task.blockers?.find((blocker) => !blocker.resolved_at && blocker.employee_id === user.id);
  const hasReview = task.assignees.some((person) => person.status === "In Review");
  const canEditProgress = employee && ["To Do", "In Progress", "Changes Requested"].includes(myStatus);
  const canSubmit = employee && ["In Progress", "Changes Requested"].includes(myStatus);
  const hasUnsavedChanges = Boolean(comment.trim() || feedback.trim() || blockerNote.trim() || minutes.trim() || files.length
    || Number(progress) !== initialProgress || reviewEmployee !== initialReviewEmployee
    || [...assigneeIds].sort().some((id, index) => id !== initialAssigneeIds[index])
    || assigneeIds.length !== initialAssigneeIds.length
    || blockerReason !== "Unclear brief");
  const doAction = (action) => onAction(action);
  const requestClose = () => {
    if (hasUnsavedChanges) {
      focusBeforeDiscardRef.current = document.activeElement;
      setConfirmDiscard(true);
    } else onClose();
  };
  const handleDialogKeyDown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      if (confirmDiscard) {
        setConfirmDiscard(false);
        focusBeforeDiscardRef.current?.focus?.();
      } else requestClose();
      return;
    }
    if (event.key !== "Tab") return;
    const focusScope = confirmDiscard ? discardDialogRef.current : drawerRef.current;
    const focusable = [...(focusScope?.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])') || [])]
      .filter((element) => element.getAttribute("aria-hidden") !== "true");
    if (!focusable.length) {
      event.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  useEffect(() => {
    previousFocusRef.current = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      const previousFocus = previousFocusRef.current;
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);
  useEffect(() => {
    setProgress(task.assignees.find((person) => person.id === user.id)?.progress || 0);
    setReviewEmployee(task.assignees.find((person) => person.status === "In Review")?.id || "");
    setAssigneeIds(task.assignees.map((person) => person.id));
  }, [task.id, task.assignees, user.id]);
  useEffect(() => {
    if (confirmDiscard) discardDialogRef.current?.querySelector("button")?.focus();
    else focusBeforeDiscardRef.current?.focus?.();
  }, [confirmDiscard]);
  const saveComment = () => { if (!comment.trim()) return; doAction(async () => { await api(`/tasks/${task.id}/comments`, json({ body: comment })); setComment(""); }); };
  const saveProgress = () => doAction(async () => { await api(`/tasks/${task.id}/progress`, json({ progress: Number(progress), comment })); setComment(""); });
  const submitReview = () => doAction(async () => { await api(`/tasks/${task.id}/submit`, json({ comment })); setComment(""); });
  const review = (decision) => doAction(async () => { await api(`/tasks/${task.id}/reviews`, json({ employeeId: reviewEmployee, decision, feedback })); setFeedback(""); });
  const uploadFiles = () => doAction(async () => {
    const form = new FormData(); [...files].forEach((file) => form.append("files", file));
    await api(`/tasks/${task.id}/attachments`, { method: "POST", body: form }); setFiles([]);
  });
  const taskActivity = [
    ...(task.history || []).map((entry) => ({ ...entry, activityType: "status" })),
    ...(task.blockerEvents || []).map((entry) => ({ ...entry, activityType: "blocker", id: `blocker-${entry.id}` })),
  ].sort((first, second) => second.created_at.localeCompare(first.created_at));
  return <div className="drawer-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) requestClose(); }}><aside ref={drawerRef} className="task-drawer" role="dialog" aria-modal="true" aria-labelledby="task-detail-title" tabIndex="-1" onKeyDown={handleDialogKeyDown}>
    <div className="drawer-top"><div><span className="eyebrow">{task.project_name || task.team_name}</span><span className={`status-pill ${statusClass(employee ? task.viewer_status : task.status)}`}>{employee ? task.viewer_status : task.status}</span></div><button ref={closeButtonRef} type="button" className="icon-button close-button" aria-label="Close task details" onClick={requestClose}>×</button></div>
    <div className="drawer-scroll"><div className="task-drawer-title"><h1 id="task-detail-title">{task.title}</h1><div className="task-properties"><span><Priority value={task.priority} /></span><span>◷ &nbsp;Due {dateLabel(task.deadline)}</span><span>◫ &nbsp;{task.estimated_hours}h estimate</span></div>
      <div className="drawer-progress-overview"><div><span>Overall progress</span><b>{task.progress}%</b></div><div className="progress-track" role="progressbar" aria-label="Overall task progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow={task.progress}><span style={{ width: `${task.progress}%` }} /></div></div></div>
      <div className="drawer-section"><h3>Instructions</h3><p className="task-description">{task.description || "No additional instructions."}</p></div>
      {task.deliverables && <div className="drawer-section"><h3>Deliverables</h3><p className="task-description">{task.deliverables}</p></div>}
      <div className="drawer-section"><h3>Assignees <span>{task.assignees.length}</span></h3><div className="drawer-assignees">{task.assignees.map((assignee) => <div key={assignee.id}><span className="avatar avatar-small">{initials(assignee.name)}</span><span><b>{assignee.name}</b><small>{assignee.status} · {assignee.progress}%</small></span></div>)}</div></div>
      {!employee && <div className="drawer-section"><h3>Reassign work</h3><fieldset className="assignee-select drawer-assignee-select">
        {employees.filter((person) => person.team_id === task.team_id).map((person) => <label key={person.id}><input type="checkbox" checked={assigneeIds.includes(person.id)}
          onChange={() => setAssigneeIds(assigneeIds.includes(person.id) ? assigneeIds.filter((id) => id !== person.id) : [...assigneeIds, person.id])} />
          <span className="avatar avatar-tiny">{initials(person.name)}</span><span>{person.name}</span></label>)}
      </fieldset><button className="button button-soft reassign-button" disabled={busy || !assigneeIds.length || assigneeIds.length === task.assignees.length && assigneeIds.every((id) => task.assignees.some((person) => person.id === id))}
        onClick={() => doAction(async () => { await api(`/tasks/${task.id}/assignees`, { method: "PUT", body: JSON.stringify({ assigneeIds }) }); })}>Save assignees</button></div>}
      {task.subtasks?.length > 0 && <div className="drawer-section"><h3>Subtasks <span>{task.subtasks.length}</span></h3>{task.subtasks.map((subtask) => <div className="subtask-row" key={subtask.id}><span>↳</span><b>{subtask.title}</b><small>{dateLabel(subtask.deadline)}</small></div>)}</div>}
      {employee && <div className="drawer-section employee-action-section"><h3>Your progress</h3><div className="progress-input-row"><input type="range" min="0" max="99" value={progress} disabled={!canEditProgress} onChange={(e) => setProgress(e.target.value)} /><b>{progress}%</b></div>
        <textarea rows="2" placeholder="Share a progress update or note…" value={comment} onChange={(e) => setComment(e.target.value)} disabled={!canEditProgress} />
        <div className="drawer-action-buttons">{canEditProgress && <button className="button button-soft" disabled={busy} onClick={saveProgress}>Save update</button>}
          {canSubmit && <button className="button button-primary" disabled={busy} onClick={submitReview}>Submit for review <span>→</span></button>}</div>
        {myStatus === "In Review" && <div className="review-waiting"><span>◷</span> Your work is with the Team Lead for review.</div>}
        {myStatus === "Completed" && <div className="review-approved"><span>✓</span> Approved — this task is complete.</div>}</div>}
      {!employee && hasReview && <div className="drawer-section review-action-section"><h3>Review submission</h3>
        <label>Employee submission<select value={reviewEmployee} onChange={(e) => setReviewEmployee(e.target.value)}>{task.assignees.filter((item) => item.status === "In Review").map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
        <textarea rows="3" placeholder="Share feedback (required when requesting changes)…" value={feedback} onChange={(e) => setFeedback(e.target.value)} />
        <div className="drawer-action-buttons"><button className="button button-soft" disabled={busy} onClick={() => review("Changes Requested")}>Request changes</button><button className="button button-primary" disabled={busy} onClick={() => review("Approved")}>Approve work <span>✓</span></button></div></div>}
      {employee && <div className="drawer-section blocker-action-section"><h3>Blocker</h3>
        {myOpenBlocker ? <div className="my-open-blocker"><b>{myOpenBlocker.reason}</b>
          {myOpenBlocker.note && <p>{myOpenBlocker.note}</p>}
          <small>Opened {new Date(myOpenBlocker.raised_at).toLocaleString()}</small>
          <button type="button" className="button button-soft" disabled={busy}
            onClick={() => doAction(async () => { await api(`/blockers/${myOpenBlocker.id}/resolve`, json({ note: "" })); })}>Mark resolved</button>
        </div> : myStatus === "Completed" ? <p className="muted">Completed assignments cannot have an open blocker.</p>
          : <form className="blocker-raise-form" onSubmit={(event) => {
            event.preventDefault();
            doAction(async () => {
              await api(`/tasks/${task.id}/blockers`, json({ reason: blockerReason, note: blockerNote }));
              setBlockerNote("");
            });
          }}>
            <label>What’s blocking you?<select value={blockerReason} onChange={(event) => setBlockerReason(event.target.value)}>
              {["Unclear brief", "Waiting on someone", "Technical issue", "Other"].map((reason) => <option key={reason}>{reason}</option>)}
            </select></label>
            <label>{blockerReason === "Other" ? "Tell us what’s blocking you" : "Optional note"}
              <textarea rows="2" maxLength="2000" value={blockerNote} required={blockerReason === "Other"}
                placeholder={blockerReason === "Other" ? "Add a short explanation…" : "Add useful context for your Team Lead…"}
                onChange={(event) => setBlockerNote(event.target.value)} /></label>
            <button type="submit" className="button button-soft" disabled={busy || blockerReason === "Other" && !blockerNote.trim()}>I’m stuck</button>
          </form>}
      </div>}
      {employee && <div className="drawer-section"><h3>Log time</h3><div className="time-entry-form"><input type="number" min="1" max="1440" placeholder="Minutes" value={minutes} onChange={(e) => setMinutes(e.target.value)} /><button className="button button-soft" disabled={busy || !minutes} onClick={() => doAction(async () => { await api("/time-entries", json({ taskId: task.id, minutes: Number(minutes) })); setMinutes(""); })}>Log time</button><span>Task time-entry API available</span></div></div>}
      <div className="drawer-section"><h3>Attachments <span>{task.attachments?.length || 0}</span></h3>
        {task.attachments?.map((attachment) => <a className="attachment-row" href={`/api/attachments/${attachment.id}`} key={attachment.id}><span className="attachment-icon">↧</span><span><b>{attachment.filename}</b><small>{attachment.uploader_name} · {(attachment.size / 1024).toFixed(0)} KB</small></span><span>↗</span></a>)}
        <div className="attachment-upload"><input type="file" multiple onChange={(e) => setFiles(e.target.files)} /><button className="button button-soft" disabled={!files.length || busy} onClick={uploadFiles}>Upload</button></div></div>
      <div className="drawer-section"><h3>Conversation <span>{task.comments?.length || 0}</span></h3>
        {task.comments?.map((item) => <div className="comment-row" key={item.id}><span className="avatar avatar-small">{initials(item.author_name)}</span><div><div className="comment-meta"><b>{item.author_name}</b><small>{new Date(item.created_at).toLocaleString()}</small></div><p>{item.body}</p></div></div>)}
        <div className="comment-compose"><textarea rows="2" placeholder="Write a comment…" value={comment} onChange={(e) => setComment(e.target.value)} /><button className="button button-soft" disabled={!comment.trim() || busy} onClick={saveComment}>Comment</button></div></div>
      <div className="drawer-section history-section"><h3>Activity history</h3>{taskActivity.map((entry) => <div className="history-item" key={entry.id}><span className="history-dot" />
        <p>{entry.activityType === "blocker"
          ? <><b>{entry.actor_name}</b> {entry.event_type === "raised" ? `reported a blocker for ${entry.employee_name}: ${entry.reason}` : `resolved ${entry.employee_name}’s ${entry.reason.toLowerCase()} blocker`}{entry.note && <> — {entry.note}</>}</>
          : <><b>{entry.actor_name}</b> {entry.from_status ? `moved ${entry.employee_name} from ${entry.from_status} to ${entry.to_status}` : `assigned this task to ${entry.employee_name}`}</>}
          <small>{new Date(entry.created_at).toLocaleString()}</small></p></div>)}</div>
    </div>
    {confirmDiscard && <div className="discard-confirm-backdrop">
      <section ref={discardDialogRef} className="discard-confirm" role="alertdialog" aria-modal="true" aria-labelledby="discard-title" aria-describedby="discard-description">
        <span className="boxed-label">UNSAVED CHANGES</span><h2 id="discard-title">Leave this task?</h2>
        <p id="discard-description">Your changes have not been saved. Discard them and close task details?</p>
        <div><button type="button" className="button button-soft" onClick={() => setConfirmDiscard(false)}>Keep editing</button>
          <button type="button" className="button button-primary" onClick={onClose}>Discard changes</button></div>
      </section>
    </div>}
    </aside></div>;
}

function NotificationPanel({ notifications, onClose, onOpen }) {
  return <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><section className="notification-panel"><div className="notification-panel-head"><div><div className="eyebrow">YOUR UPDATES</div><h2>Notifications</h2></div><button className="icon-button" onClick={onClose}>×</button></div>
    {notifications.map((item) => <button className={`notification-item ${item.read_at ? "read" : ""}`} key={item.id} onClick={() => onOpen(item)}><span className={`notification-icon ${item.kind}`}>{item.kind === "approved" ? "✓" : item.kind === "review" ? "◷" : "↗"}</span><span><b>{item.message}</b><small>{new Date(item.created_at).toLocaleString()}</small></span>{!item.read_at && <i />}</button>)}
    {!notifications.length && <EmptyState title="All caught up." text="Updates about your work will appear here." />}</section></div>;
}

function Modal({ title, subtitle, onClose, children }) {
  return <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><section className="modal-card"><div className="modal-heading"><div><h2>{title}</h2><p>{subtitle}</p></div><button className="icon-button" onClick={onClose}>×</button></div>{children}</section></div>;
}

function Priority({ value }) { return <span className={`priority-label ${statusClass(value)}`}><i />{value}</span>; }
function EmptyState({ title, text }) { return <div className="empty-state"><div className="empty-icon">◌</div><b>{title}</b><span>{text}</span></div>; }
function NavIcon({ name }) {
  const paths = { Overview: "◫", Tasks: "▤", "My Tasks": "▤", Projects: "◈", Team: "♧", Organization: "⌂", Notifications: "♧" };
  return <span className="nav-icon">{paths[name] || "◫"}</span>;
}
function ViewIcon({ name }) {
  const icons = { Table: "▤", Board: "▦", Calendar: "▦", List: "☷", "My Tasks": "◉" };
  return <span className="view-icon">{icons[name]}</span>;
}

createRoot(document.getElementById("root")).render(<App />);
