import { createPortal } from "react-dom";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { rankFocusAssignments } from "./server/focus.js";
import { kolkataDate, layoutOrbitTasks, orbitRingGeometry, orbitTaskStatus, prepareOrbitTasks } from "./mission-orbit-data.js";

const trailSize = 16;
const vertexSource = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
const fragmentSource = `
precision highp float;
uniform vec2 res;
uniform float t;
uniform vec3 hole;
uniform float pixelRatio;
uniform vec3 trail[${trailSize}];
float hash(float n){return fract(sin(n)*43758.5453);}
float noise(float x){float i=floor(x),f=fract(x);return mix(hash(i),hash(i+1.),f*f*(3.-2.*f));}
void main(){
 vec2 uv=gl_FragCoord.xy/res;float a=res.x/res.y;vec2 p=vec2(uv.x*a,uv.y);
 float glow=0.;vec2 push=vec2(0.);
 for(int i=0;i<${trailSize};i++){vec2 d=p-vec2(trail[i].x*a,trail[i].y);
  float w=exp(-dot(d,d)*90.)*trail[i].z;glow+=w;push+=d*w;}
 glow=min(glow,1.);
 vec2 q=p-push*.12;
 vec2 hc=vec2(hole.x*a,hole.y),hd=q-hc;float r=length(hd);
 float f=exp(-r*r*55.)*hole.z,ang=f*2.6,cs=cos(ang),sn=sin(ang);
 q=hc+mat2(cs,sn,-sn,cs)*hd*(1.+f*1.1);
 float sway=sin(q.y*4.+q.x*2.+t*.25)*.05+sin(q.y*9.-t*.18)*.012;
 float x=(q.x+sway)*330.;
 float fibre=pow(noise(x),2.)*.75+noise(x*.37+7.)*.35;
 float c1=.40+.16*sin(q.x*3.2-t*.22-1.6)+.07*sin(q.x*7.+t*.3)+.10*(q.x/a-.5);
 float c2=.10+.09*sin(q.x*4.1+t*.17+1.)+.04*sin(q.x*9.-t*.2);
 float band=0.;
 float d1=q.y-c1,d2=q.y-c2;
 band+=d1<0.?exp(d1*5.5):exp(-d1*d1*900.);
 band+=(d2<0.?exp(d2*8.):exp(-d2*d2*700.))*.75;
 float upper=(1.-smoothstep(.1,.9,abs(q.x/a-.12)))*.22+.07;
 float light=band*.9+upper+glow*.55;
 vec3 col=vec3(.075,.012,.006);
 col+=vec3(.52,.095,.012)*light*(.35+fibre);
 col+=vec3(.42,.20,.035)*pow(max(band*.8+glow*.7,0.),2.)*fibre*.55;
 float d=length(p-hc)*res.y/pixelRatio,th=atan(p.y-hc.y,p.x-hc.x);
 float rim=exp(-pow((d-19.)/2.2,2.));
 float disc=exp(-pow((d-26.)/9.,2.))*(.55+.45*sin(th*2.-t*4.+d*.12));
 col+=(vec3(1.,.52,.2)*rim+vec3(.8,.25,.04)*disc*.7)*hole.z;
 col=mix(col,vec3(.012,.002,.001),(1.-smoothstep(15.,19.,d))*hole.z);
 gl_FragColor=vec4(col,1.);
}`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) {
    console.error("Mission Orbit could not create a WebGL shader.");
    return null;
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  console.error("Mission Orbit WebGL shader failed:", gl.getShaderInfoLog(shader));
  gl.deleteShader(shader);
  return null;
}

function createProgram(gl) {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  if (!vertex || !fragment) {
    if (vertex) gl.deleteShader(vertex);
    if (fragment) gl.deleteShader(fragment);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    console.error("Mission Orbit could not create a WebGL program.");
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    return null;
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  console.error("Mission Orbit WebGL program failed:", gl.getProgramInfoLog(program));
  gl.deleteProgram(program);
  return null;
}

export function MissionOrbitBackground({ containerRef }) {
  const canvasRef = useRef(null);
  const [webglFailed, setWebglFailed] = useState(false);

  useEffect(() => {
    const hero = containerRef.current;
    const canvas = canvasRef.current;
    if (!hero || !canvas) return undefined;
    const gl = canvas.getContext("webgl", { alpha: false, antialias: false });
    if (!gl) {
      setWebglFailed(true);
      return undefined;
    }

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
    const trail = new Float32Array(trailSize * 3);
    const pointer = { x: 0.5, y: 0.5 };
    let previousPointer = { ...pointer };
    const orbitTilt = { targetX: 0, targetY: 0, currentX: 0, currentY: 0 };
    const hole = { x: 0.5, y: 0.5, power: 0, target: 0 };
    const lastClientPointer = { x: 0, y: 0 };
    let resources = null;
    let trailIndex = 0;
    let sinceTrail = 0;
    let time = 0;
    let lastFrame = 0;
    let pixelRatio = 1;
    let frame = 0;
    let visible = false;
    let pointerInside = false;
    let pointerEligible = false;
    let hasClientPointer = false;
    let contextLost = false;

    const initializeResources = () => {
      const program = createProgram(gl);
      if (!program) return false;
      const buffer = gl.createBuffer();
      if (!buffer) {
        console.error("Mission Orbit could not create a WebGL buffer.");
        gl.deleteProgram(program);
        return false;
      }

      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const position = gl.getAttribLocation(program, "p");
      if (position < 0) {
        console.error("Mission Orbit WebGL program has no position attribute.");
        gl.deleteBuffer(buffer);
        gl.deleteProgram(program);
        return false;
      }
      gl.enableVertexAttribArray(position);
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
      resources = {
        program,
        buffer,
        resolution: gl.getUniformLocation(program, "res"),
        time: gl.getUniformLocation(program, "t"),
        hole: gl.getUniformLocation(program, "hole"),
        pixelRatio: gl.getUniformLocation(program, "pixelRatio"),
        trail: gl.getUniformLocation(program, "trail[0]"),
      };
      return true;
    };

    const setCursorVisibility = () => {
      const hideCursor = Boolean(
        resources && !contextLost && pointerEligible && hole.power > 0.04
        && hole.target > 0.04 && !reducedMotion.matches && finePointer.matches,
      );
      hero.classList.toggle("mission-blackhole-active", hideCursor);
    };

    const render = (delta) => {
      if (!resources || contextLost) {
        hero.classList.remove("mission-blackhole-active");
        return;
      }
      time += delta;
      const ease = 1 - Math.exp(-delta * 3.5);
      const holeEase = 1 - Math.exp(-delta * 28);
      sinceTrail += delta;
      for (let index = 0; index < trailSize; index += 1) {
        trail[index * 3 + 2] *= Math.exp(-delta * 2.6);
      }
      const speed = Math.hypot(pointer.x - previousPointer.x, pointer.y - previousPointer.y);
      if (pointerInside && sinceTrail > 0.04 && speed > 0.003) {
        trail.set([pointer.x, 1 - pointer.y, Math.min(0.25 + speed * 8, 0.8)], trailIndex * 3);
        trailIndex = (trailIndex + 1) % trailSize;
        previousPointer = { ...pointer };
        sinceTrail = 0;
      }
      if (pointerInside) {
        hole.x += (pointer.x - hole.x) * holeEase;
        hole.y += (pointer.y - hole.y) * holeEase;
      }
      hole.power += (hole.target - hole.power) * (1 - Math.exp(-delta * 6));
      gl.uniform2f(resources.resolution, canvas.width, canvas.height);
      gl.uniform1f(resources.time, time);
      gl.uniform3f(resources.hole, hole.x, 1 - hole.y, hole.power);
      gl.uniform1f(resources.pixelRatio, pixelRatio);
      gl.uniform3fv(resources.trail, trail);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      orbitTilt.currentX += (orbitTilt.targetX - orbitTilt.currentX) * ease;
      orbitTilt.currentY += (orbitTilt.targetY - orbitTilt.currentY) * ease;
      const stage = hero.querySelector(".mission-orbit-stage");
      stage?.style.setProperty("--mission-tilt-x", `${orbitTilt.currentX}deg`);
      stage?.style.setProperty("--mission-tilt-y", `${orbitTilt.currentY}deg`);
      setCursorVisibility();
    };

    const drawFrame = (now) => {
      frame = 0;
      const delta = Math.min((now - lastFrame) / 1000 || 0, 0.05);
      lastFrame = now;
      render(delta);
      if (visible && !document.hidden && !reducedMotion.matches && !contextLost) {
        frame = window.requestAnimationFrame(drawFrame);
      }
    };
    const resize = () => {
      const bounds = hero.getBoundingClientRect();
      pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.max(1, Math.round(bounds.width * pixelRatio));
      canvas.height = Math.max(1, Math.round(bounds.height * pixelRatio));
      if (resources && !contextLost) gl.viewport(0, 0, canvas.width, canvas.height);
      if (hasClientPointer) refreshPointer();
      if (reducedMotion.matches) render(0);
    };

    const interactiveSelector = [
      "a", "button", "input", "select", "textarea",
      '[role="button"]', '[role="link"]', '[contenteditable="true"]',
      ".mission-planet", ".mission-core", ".mission-preview", ".mission-ring-action",
      ".mission-key-panel", ".mission-key-backdrop",
    ].join(",");
    const isInteractiveTarget = (target) => {
      const element = target instanceof Element ? target : target?.parentElement;
      return Boolean(element?.closest(interactiveSelector));
    };
    const updatePointerFromClient = (clientX, clientY, target) => {
      const bounds = hero.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      lastClientPointer.x = clientX;
      lastClientPointer.y = clientY;
      hasClientPointer = true;
      const withinHero = clientX >= bounds.left && clientX <= bounds.right
        && clientY >= bounds.top && clientY <= bounds.bottom;
      const elementAtPointer = target || (withinHero ? document.elementFromPoint(clientX, clientY) : null);
      pointerInside = withinHero && (!elementAtPointer || hero.contains(elementAtPointer));
      if (pointerInside) {
        pointer.x = (clientX - bounds.left) / bounds.width;
        pointer.y = (clientY - bounds.top) / bounds.height;
      }
      pointerEligible = pointerInside && finePointer.matches && !reducedMotion.matches
        && !isInteractiveTarget(elementAtPointer);
      const fadeDistance = Math.min(220, bounds.height * 0.28);
      const fadeStart = bounds.bottom - fadeDistance;
      const fadeProgress = Math.max(0, Math.min(1, (clientY - fadeStart) / fadeDistance));
      const smoothFade = fadeProgress * fadeProgress * (3 - 2 * fadeProgress);
      hole.target = pointerEligible ? 1 - smoothFade : 0;
      if (pointerEligible && hole.power < 0.05) {
        hole.x = pointer.x;
        hole.y = pointer.y;
      }
      if (!pointerEligible) hero.classList.remove("mission-blackhole-active");

      const stage = hero.querySelector(".mission-orbit-stage");
      const stageBounds = stage?.getBoundingClientRect();
      if (stageBounds?.width && stageBounds.height) {
        orbitTilt.targetX = -Math.max(-1, Math.min(1, (clientY - stageBounds.top - stageBounds.height / 2) / (stageBounds.height / 2))) * 2.4;
        orbitTilt.targetY = Math.max(-1, Math.min(1, (clientX - stageBounds.left - stageBounds.width / 2) / (stageBounds.width / 2))) * 2.4;
      }
    };
    function refreshPointer() {
      if (!hasClientPointer) return;
      updatePointerFromClient(
        lastClientPointer.x,
        lastClientPointer.y,
        document.elementFromPoint(lastClientPointer.x, lastClientPointer.y),
      );
    }
    const move = (event) => {
      if (event.pointerType === "touch") {
        leave();
        return;
      }
      if (event.pointerType !== "mouse" && event.pointerType !== "pen") return;
      updatePointerFromClient(event.clientX, event.clientY, event.target);
    };
    const leave = () => {
      pointerInside = false;
      pointerEligible = false;
      hole.target = 0;
      orbitTilt.targetX = 0;
      orbitTilt.targetY = 0;
      hero.classList.remove("mission-blackhole-active");
    };
    const pointerDown = (event) => {
      if (event.pointerType === "touch") leave();
    };
    const start = () => {
      if (frame || !resources || contextLost || !visible || document.hidden || reducedMotion.matches) return;
      lastFrame = performance.now();
      frame = window.requestAnimationFrame(drawFrame);
    };
    const stop = () => {
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
    };
    const syncMotion = () => {
      stop();
      if (reducedMotion.matches) {
        pointerInside = false;
        pointerEligible = false;
        hole.target = 0;
        hole.power = 0;
        trail.fill(0);
        orbitTilt.targetX = 0;
        orbitTilt.targetY = 0;
        orbitTilt.currentX = 0;
        orbitTilt.currentY = 0;
        hero.classList.remove("mission-blackhole-active");
        hero.querySelector(".mission-orbit-stage")?.style.setProperty("--mission-tilt-x", "0deg");
        hero.querySelector(".mission-orbit-stage")?.style.setProperty("--mission-tilt-y", "0deg");
        render(0);
        return;
      }
      if (!finePointer.matches || document.hidden) {
        pointerEligible = false;
        hole.target = 0;
        hero.classList.remove("mission-blackhole-active");
      } else {
        refreshPointer();
      }
      if (visible && !document.hidden) start();
    };
    const contextLostHandler = (event) => {
      event.preventDefault();
      contextLost = true;
      resources = null;
      stop();
      pointerEligible = false;
      hole.target = 0;
      hero.classList.remove("mission-blackhole-active");
      setWebglFailed(true);
    };
    const contextRestoredHandler = () => {
      contextLost = false;
      if (!initializeResources()) {
        setWebglFailed(true);
        return;
      }
      setWebglFailed(false);
      resize();
      syncMotion();
    };
    const initialBounds = hero.getBoundingClientRect();
    visible = initialBounds.bottom > 0 && initialBounds.top < window.innerHeight;
    if (!initializeResources()) setWebglFailed(true);
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) start();
      else {
        stop();
        pointerEligible = false;
        hole.target = 0;
        hero.classList.remove("mission-blackhole-active");
      }
    }, { threshold: 0.01 });
    observer.observe(hero);
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(hero);
    hero.addEventListener("pointermove", move, { passive: true });
    hero.addEventListener("pointerleave", leave);
    hero.addEventListener("pointerdown", pointerDown, { passive: true });
    canvas.addEventListener("webglcontextlost", contextLostHandler);
    canvas.addEventListener("webglcontextrestored", contextRestoredHandler);
    window.addEventListener("scroll", refreshPointer, { passive: true });
    window.addEventListener("resize", resize, { passive: true });
    reducedMotion.addEventListener("change", syncMotion);
    finePointer.addEventListener("change", syncMotion);
    document.addEventListener("visibilitychange", syncMotion);
    resize();
    syncMotion();

    return () => {
      stop();
      observer.disconnect();
      resizeObserver.disconnect();
      hero.removeEventListener("pointermove", move);
      hero.removeEventListener("pointerleave", leave);
      hero.removeEventListener("pointerdown", pointerDown);
      canvas.removeEventListener("webglcontextlost", contextLostHandler);
      canvas.removeEventListener("webglcontextrestored", contextRestoredHandler);
      window.removeEventListener("scroll", refreshPointer);
      window.removeEventListener("resize", resize);
      reducedMotion.removeEventListener("change", syncMotion);
      finePointer.removeEventListener("change", syncMotion);
      document.removeEventListener("visibilitychange", syncMotion);
      hero.classList.remove("mission-blackhole-active");
      hero.querySelector(".mission-orbit-stage")?.style.removeProperty("--mission-tilt-x");
      hero.querySelector(".mission-orbit-stage")?.style.removeProperty("--mission-tilt-y");
      if (resources && !contextLost) {
        gl.deleteBuffer(resources.buffer);
        gl.deleteProgram(resources.program);
      }
    };
  }, [containerRef]);

  return <div className={`mission-background ${webglFailed ? "webgl-fallback" : ""}`} aria-hidden="true">
    <canvas ref={canvasRef} />
  </div>;
}

function createDemoTasks() {
  const today = kolkataDate();
  const dateAtOffset = (offset) => {
    const [year, month, day] = today.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, day + offset)).toISOString().slice(0, 10);
  };
  return [
    { id: "sample-1", title: "Resolve launch-day blocker", priority: "Urgent", status: "In Progress", viewer_status: "In Progress", deadline: dateAtOffset(-2), open_blocker_count: 1 },
    { id: "sample-2", title: "Approve revised onboarding", priority: "High", status: "In Review", viewer_status: "In Review", deadline: dateAtOffset(0), open_blocker_count: 0 },
    { id: "sample-3", title: "Prepare customer handover", priority: "Urgent", status: "Changes Requested", viewer_status: "Changes Requested", deadline: dateAtOffset(1), open_blocker_count: 0 },
    { id: "sample-4", title: "Update release checklist", priority: "Medium", status: "To Do", viewer_status: "To Do", deadline: dateAtOffset(2), open_blocker_count: 0 },
    { id: "sample-5", title: "Review analytics dashboard", priority: "High", status: "In Progress", viewer_status: "In Progress", deadline: dateAtOffset(6), open_blocker_count: 0 },
    { id: "sample-6", title: "Document support workflow", priority: "Low", status: "To Do", viewer_status: "To Do", deadline: null, open_blocker_count: 0 },
    { id: "sample-7", title: "Audit team permissions", priority: "Medium", status: "Approved", viewer_status: "Approved", deadline: dateAtOffset(4), open_blocker_count: 2 },
    { id: "sample-8", title: "Plan next iteration", priority: "Low", status: "Changes Requested", viewer_status: "Changes Requested", deadline: dateAtOffset(3), open_blocker_count: 0 },
  ].map((task, index) => ({
    ...task,
    team_name: "Orbit sample team",
    assignees: Array.from({ length: task.open_blocker_count || 1 }, (_unused, assigneeIndex) => ({
      id: `sample-assignee-${index}-${assigneeIndex}`,
      name: ["Alex", "Jordan", "Riley"][assigneeIndex % 3],
      status: task.status,
    })),
    assignment_status: task.viewer_status,
    has_open_blocker: task.open_blocker_count > 0,
    created_at: new Date(Date.now() - index * 86400000).toISOString(),
  }));
}

const statusDetails = {
  "To Do": { icon: "○", color: "todo" },
  "In Progress": { icon: "↗", color: "progress" },
  "In Review": { icon: "◷", color: "review" },
  "Changes Requested": { icon: "!", color: "changes" },
  Approved: { icon: "✓", color: "approved" },
  Completed: { icon: "✓", color: "completed" },
};

const formatDueDate = (deadline) => deadline
  ? new Date(`${deadline}T12:00:00+05:30`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
  : "No due date";

export function MissionOrbit({
  tasks,
  dashboard,
  dashboardReady,
  dashboardError,
  user,
  onOpenTask,
  onNavigate,
  taskPage,
  demoMode,
}) {
  const stageRef = useRef(null);
  const keyTriggerRef = useRef(null);
  const keyPanelRef = useRef(null);
  const keyCloseRef = useRef(null);
  const touchActionRef = useRef(false);
  const previousStatusesRef = useRef(new Map());
  const previousLayoutRef = useRef(new Map());
  const completionTimersRef = useRef(new Set());
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [keyOpen, setKeyOpen] = useState(false);
  const [keySheet, setKeySheet] = useState(() => window.matchMedia("(max-width: 640px)").matches);
  const [selectedId, setSelectedId] = useState("");
  const [coreActive, setCoreActive] = useState(false);
  const [listMode, setListMode] = useState(false);
  const [demoTasks, setDemoTasks] = useState(() => demoMode ? createDemoTasks() : []);
  const [completingPlanets, setCompletingPlanets] = useState([]);
  const isEmployee = user.role === "employee";
  const sourceTasks = demoMode ? demoTasks : tasks;
  const prepared = useMemo(
    () => prepareOrbitTasks(sourceTasks, user.role),
    [sourceTasks, user.role],
  );
  const stageLayout = useMemo(
    () => layoutOrbitTasks(prepared.tasks, stageSize.width, stageSize.height),
    [prepared.tasks, stageSize],
  );
  const mapCrowded = stageSize.width > 0 && stageLayout.crowded;
  const displayedTasks = stageLayout.crowded ? prepared.tasks : stageLayout.planets.map((planet) => ({
    ...planet.task,
    orbitX: planet.x,
    orbitY: planet.y,
    orbitSize: planet.size,
  }));
  const focusCandidates = useMemo(() => {
    if (!isEmployee) return displayedTasks.slice(0, 3);
    if (demoMode) {
      return rankFocusAssignments(sourceTasks, new Date(), 3)
        .filter((task) => displayedTasks.some((candidate) => candidate.id === task.id));
    }
    return (dashboard.focusToday || [])
      .filter((task) => displayedTasks.some((candidate) => candidate.id === task.id))
      .slice(0, 3);
  }, [dashboard.focusToday, demoMode, displayedTasks, isEmployee, sourceTasks]);
  const selectedTask = prepared.tasks.find((task) => task.id === selectedId);
  const coreTask = focusCandidates[0];
  const positions = stageLayout.planets;
  const canShowList = prepared.tasks.length > 0;

  useEffect(() => {
    if (!stageRef.current) return undefined;
    const resizeObserver = new ResizeObserver(([entry]) => {
      setStageSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      });
    });
    resizeObserver.observe(stageRef.current);
    return () => resizeObserver.disconnect();
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 640px)");
    const sync = () => setKeySheet(media.matches);
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  const closeMapKey = useCallback((returnFocus = false) => {
    setKeyOpen(false);
    if (returnFocus) window.requestAnimationFrame(() => keyTriggerRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!keyOpen) return undefined;
    const panel = keyPanelRef.current;
    const trigger = keyTriggerRef.current;
    keyCloseRef.current?.focus({ preventScroll: true });
    const handlePointerDown = (event) => {
      if (panel?.contains(event.target) || trigger?.contains(event.target)) return;
      closeMapKey(keySheet);
    };
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeMapKey(true);
        return;
      }
      if (!keySheet || event.key !== "Tab" || !panel) return;
      const focusable = [...panel.querySelectorAll(
        'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      )];
      if (!focusable.length) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !panel.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [closeMapKey, keyOpen, keySheet]);

  useEffect(() => {
    const previousStatuses = previousStatusesRef.current;
    const newlyCompleted = sourceTasks.filter((task) =>
      orbitTaskStatus(task, user.role) === "Completed"
      && previousStatuses.has(task.id)
      && previousStatuses.get(task.id) !== "Completed");
    const transitions = newlyCompleted
      .map((task) => previousLayoutRef.current.get(task.id))
      .filter(Boolean);
    if (transitions.length) {
      setCompletingPlanets((current) => [...current, ...transitions]);
      const timer = window.setTimeout(() => {
        setCompletingPlanets((current) => current.filter((planet) =>
          !transitions.some((transition) => transition.task.id === planet.task.id)));
        completionTimersRef.current.delete(timer);
      }, 760);
      completionTimersRef.current.add(timer);
    }
    previousStatusesRef.current = new Map(sourceTasks.map((task) => [
      task.id,
      orbitTaskStatus(task, user.role),
    ]));
  }, [sourceTasks, user.role]);

  useEffect(() => {
    previousLayoutRef.current = new Map(positions.map((planet) => [planet.task.id, planet]));
  }, [positions]);

  useEffect(() => () => {
    completionTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    completionTimersRef.current.clear();
  }, []);

  useEffect(() => {
    if (mapCrowded) setListMode(true);
  }, [mapCrowded]);

  useEffect(() => {
    if (selectedId && !prepared.tasks.some((task) => task.id === selectedId)) setSelectedId("");
  }, [prepared.tasks, selectedId]);

  const activateTask = (task, event) => {
    const fromKeyboard = event.detail === 0;
    const isTouch = touchActionRef.current || (!fromKeyboard && window.matchMedia("(hover: none)").matches);
    touchActionRef.current = false;
    setSelectedId(task.id);
    if (!demoMode && !isTouch) onOpenTask(task.id);
  };
  const simulateCompletion = () => {
    const task = selectedTask || prepared.tasks[0];
    if (!task) return;
    setDemoTasks((current) => current.map((candidate) => candidate.id === task.id
      ? { ...candidate, status: "Completed", viewer_status: "Completed", assignment_status: "Completed" }
      : candidate));
    setSelectedId("");
  };
  const handleEscape = (event) => {
    if (event.key === "Escape") {
      setSelectedId("");
      setCoreActive(false);
      stageRef.current?.querySelector(":focus")?.blur();
    }
  };
  const selectedBlockerCount = selectedTask?.blockerCount || 0;
  const allDone = dashboardReady && !dashboardError && prepared.totalCount === 0;
  const mapState = dashboardError && !demoMode
    ? "error"
    : !dashboardReady && !demoMode
      ? "loading"
      : allDone && !demoMode
        ? "empty"
        : "ready";
  const rings = orbitRingGeometry(stageSize.width || 560, stageSize.height || 420);
  const showPlanets = mapState === "ready" && canShowList && !listMode && !mapCrowded;
  const mapKeyPanel = keyOpen && <div
    className={`mission-key-panel ${keySheet ? "is-sheet" : ""}`}
    id="mission-key-panel"
    ref={keyPanelRef}
    role="dialog"
    aria-labelledby="mission-key-title"
    aria-modal={keySheet || undefined}
    tabIndex="-1">
    <div className="mission-key-panel-header">
      <h3 id="mission-key-title">Map key</h3>
      <button ref={keyCloseRef} type="button" className="mission-key-close" onClick={() => closeMapKey(true)}>Close</button>
    </div>
    <div className="mission-key-sections">
      <section className="mission-key-section" aria-labelledby="mission-key-due">
        <h4 id="mission-key-due">Due</h4>
        <div className="mission-key-grid">
          {rings.map((ring, index) => <div className="mission-key-item" key={ring.label}>
            <svg className={`mission-key-ring mission-key-ring-${index}`} viewBox="0 0 18 14" aria-hidden="true">
              <ellipse cx="9" cy="7" rx="7.5" ry="5.5" />
            </svg>
            <span>{ring.label}</span>
          </div>)}
        </div>
      </section>
      <section className="mission-key-section" aria-labelledby="mission-key-status">
        <h4 id="mission-key-status">Status</h4>
        <div className="mission-key-grid">
          {Object.entries(statusDetails).filter(([status]) => status !== "Completed").map(([status, detail]) =>
            <div className="mission-key-item" key={status}>
              <i className={`mission-key-status-icon status-${detail.color}`} aria-hidden="true">{detail.icon}</i>
              <span>{status}</span>
            </div>)}
        </div>
      </section>
      <section className="mission-key-section mission-key-priorities" aria-labelledby="mission-key-priority">
        <h4 id="mission-key-priority">Priority</h4>
        <div className="mission-key-priority-grid">
          <div><i className="size-low" aria-hidden="true" /><span>Low</span></div>
          <div><i className="size-medium" aria-hidden="true" /><span>Medium</span></div>
          <div><i className="size-high" aria-hidden="true" /><span>High</span></div>
          <div><i className="size-urgent" aria-hidden="true" /><span>Urgent</span></div>
        </div>
      </section>
    </div>
  </div>;

  return <section className="mission-orbit" aria-label="Mission Orbit live task map" onKeyDown={handleEscape}>
    <div className={`mission-orbit-stage ${selectedId || coreActive ? "is-paused" : ""} ${selectedId ? "has-selection" : ""} ${mapState === "empty" ? "is-empty" : ""}`}
      ref={stageRef} aria-label="Task planets arranged by urgency">
      <svg className="mission-orbit-rings" viewBox={`0 0 ${stageSize.width || 560} ${stageSize.height || 420}`} preserveAspectRatio="none" aria-hidden="true">
        {rings.map((ring, index) => {
          const labelAngle = -Math.PI * 0.73;
          const labelX = ring.centerX + Math.cos(labelAngle) * ring.rx;
          const labelY = ring.centerY + Math.sin(labelAngle) * ring.ry;
          return <g key={ring.label} className={`mission-ring mission-ring-${index}`}
            transform={`rotate(${ring.rotation} ${ring.centerX} ${ring.centerY})`}>
            <ellipse cx={ring.centerX} cy={ring.centerY} rx={ring.rx} ry={ring.ry} />
            <text x={labelX} y={labelY} textAnchor="middle">{ring.label.toUpperCase()}</text>
          </g>;
        })}
        {mapState === "empty" && <ellipse className="mission-empty-light" cx={rings[0].centerX} cy={rings[0].centerY}
          rx={rings[0].rx} ry={rings[0].ry} pathLength="1000" />}
      </svg>
      <svg className={`mission-connectors ${coreActive ? "is-active" : ""}`}
        viewBox={`0 0 ${stageSize.width || 560} ${stageSize.height || 420}`} preserveAspectRatio="none" aria-hidden="true">
        {coreActive && positions.filter((planet) => focusCandidates.some((task) => task.id === planet.task.id)).map((planet) =>
          <line key={planet.task.id} x1={(stageSize.width || 560) / 2} y1={(stageSize.height || 420) / 2} x2={planet.x} y2={planet.y} />)}
      </svg>
      <button type="button" className={`mission-core ${coreActive ? "is-active" : ""}`}
        aria-label={`${isEmployee ? "My focus tasks" : "Most urgent tasks"}: ${focusCandidates.map((task) => task.title).join(", ") || "none"}`}
        aria-expanded={coreActive}
        onPointerEnter={(event) => { if (event.pointerType === "mouse" || event.pointerType === "pen") setCoreActive(true); }}
        onPointerLeave={() => { if (!document.activeElement?.classList.contains("mission-core")) setCoreActive(false); }}
        onFocus={() => setCoreActive(true)}
        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setCoreActive(false); }}
        onClick={(event) => {
          if (event.detail === 0 && coreTask) {
            if (demoMode) setSelectedId(coreTask.id);
            else onOpenTask(coreTask.id);
          } else setCoreActive(true);
        }}>
        <span>{isEmployee ? "YOU" : "YOUR TEAMS"}</span><b>O</b><small>{focusCandidates.length} {isEmployee ? "focus" : "urgent"}</small>
      </button>
      {mapState === "empty" && <div className="mission-empty-label" role="status"><b>All clear</b></div>}
      {coreActive && focusCandidates.length > 0 && <div className="mission-focus-summary" aria-live="polite">
        <b>{isEmployee ? "MY FOCUS TODAY" : "MOST URGENT"}</b>
        <span>{focusCandidates.map((task) => task.title).join(" · ")}</span>
      </div>}
      {showPlanets && positions.map((planet) => {
        const task = planet.task;
        const detail = statusDetails[task.orbitStatus] || statusDetails["To Do"];
        const blockerText = task.blockerCount
          ? isEmployee ? "Open blocker" : `${task.blockerCount} ${task.blockerCount === 1 ? "assignee" : "assignees"} blocked`
          : "";
        return <button key={task.id} type="button"
          className={`mission-planet status-${detail.color} ${task.blockerCount ? "has-blocker" : ""} ${selectedId === task.id ? "is-selected" : ""} ${focusCandidates.some((candidate) => candidate.id === task.id) && coreActive ? "is-focus" : ""}`}
          style={{
            left: `${planet.x}px`,
            top: `${planet.y}px`,
            "--planet-size": `${planet.size}px`,
            "--planet-visual-size": `${planet.visualSize}px`,
            "--planet-x": `${planet.x}px`,
            "--planet-y": `${planet.y}px`,
          }}
          aria-label={`${task.title}. ${task.priority} priority, ${task.orbitStatus}, ${formatDueDate(task.deadline)}${blockerText ? `, ${blockerText}` : ""}`}
          onPointerDown={(event) => { touchActionRef.current = event.pointerType === "touch"; }}
          onPointerEnter={(event) => { if (event.pointerType === "mouse" || event.pointerType === "pen") setSelectedId(task.id); }}
          onFocus={() => setSelectedId(task.id)}
          onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") touchActionRef.current = false; }}
          onClick={(event) => activateTask(task, event)}>
          <span className="mission-planet-visual"><b aria-hidden="true">{detail.icon}</b>{task.blockerCount > 0 && <i aria-hidden="true">!</i>}</span>
        </button>;
      })}
      {completingPlanets.map((planet) => <span key={`complete-${planet.task.id}`} className="mission-completion-flight"
        style={{
          left: `${planet.x}px`,
          top: `${planet.y}px`,
          "--planet-size": `${planet.size}px`,
          "--planet-x": `${planet.x}px`,
          "--planet-y": `${planet.y}px`,
        }} aria-hidden="true">
        <i className="mission-completion-burst" />
      </span>)}
    </div>
    <div className="mission-keybar">
      <div className="mission-key-identity">
        <span>Mission Orbit</span><i aria-hidden="true">·</i><span>Live task map</span>
        {demoMode && <span className="mission-sample-label">Sample data</span>}
      </div>
      {canShowList && mapState === "ready" && <div className="mission-map-toolbar">
        <button type="button" className="mission-view-toggle" aria-pressed={listMode} onClick={() => setListMode((current) => !current)}>
          {listMode ? "Show map" : "Show list"}
        </button>
        <button type="button" className="mission-view-all" onClick={() => onNavigate(taskPage)}>
          View all tasks{prepared.hiddenCount > 0 ? <span>+{prepared.hiddenCount} more</span> : <span>↗</span>}
        </button>
      </div>}
      <button ref={keyTriggerRef} type="button" className="mission-key-trigger" aria-expanded={keyOpen}
        aria-controls="mission-key-panel" onClick={() => { if (keyOpen) closeMapKey(true); else setKeyOpen(true); }}>Map key</button>
      {keyOpen && !keySheet && <div className="mission-key-popover">{mapKeyPanel}</div>}
    </div>
    {keyOpen && keySheet && createPortal(
      <div className="mission-key-backdrop">{mapKeyPanel}</div>,
      document.body,
    )}
    {mapState === "loading" && <div className="mission-state" role="status">Loading your task map…</div>}
    {mapState === "error" && <div className="mission-state mission-state-error" role="alert">{dashboardError}</div>}
    {mapCrowded && canShowList && <p className="mission-crowded-note">The map is compact at this size; use the task list to select a planet.</p>}
    {(listMode || mapCrowded) && canShowList && mapState === "ready" && <ul className="mission-task-list" aria-label="Unfinished tasks">
      {prepared.tasks.map((task) => {
        const detail = statusDetails[task.orbitStatus] || statusDetails["To Do"];
        return <li key={task.id}><button type="button" onPointerDown={(event) => { touchActionRef.current = event.pointerType === "touch"; }}
          onFocus={() => setSelectedId(task.id)} onClick={(event) => activateTask(task, event)}>
          <span className={`mission-list-status status-${detail.color}`} aria-hidden="true">{detail.icon}</span>
          <span><b>{task.title}</b><small>{task.priority} · {task.orbitStatus} · {formatDueDate(task.deadline)}</small></span>
          {task.blockerCount > 0 && <em>{isEmployee ? "Blocker" : `${task.blockerCount} blocked`}</em>}
        </button></li>;
      })}
    </ul>}
    {selectedTask && mapState === "ready" && <article className="mission-preview" aria-live="polite">
      <div className="mission-preview-top">
        <span className="mission-preview-label">PLANET PREVIEW</span>
        <button type="button" className="mission-preview-close" aria-label="Close preview" onClick={() => setSelectedId("")}>×</button>
      </div>
      <h3>{selectedTask.title}</h3>
      <div className="mission-preview-meta">
        <span>Due {formatDueDate(selectedTask.deadline)}</span>
        <span className={`status-${(statusDetails[selectedTask.orbitStatus] || statusDetails["To Do"]).color}`}>{selectedTask.priority} priority</span>
        <span className={`status-${(statusDetails[selectedTask.orbitStatus] || statusDetails["To Do"]).color}`}>{selectedTask.orbitStatus}</span>
      </div>
      {selectedBlockerCount > 0 && <p className="mission-preview-blocker" role="status">
        {isEmployee ? "Open blocker on this assignment." : `${selectedBlockerCount} ${selectedBlockerCount === 1 ? "assignee is" : "assignees are"} blocked on this task.`}
      </p>}
      {demoMode
        ? <button type="button" className="mission-preview-action" disabled>Sample preview only</button>
        : <button type="button" className="mission-preview-action" onClick={() => onOpenTask(selectedTask.id)}>View task <span aria-hidden="true">↗</span></button>}
    </article>}
    {!selectedTask && canShowList && mapState === "ready" && <p className="mission-preview-hint">Select a planet to preview its task.</p>}
    <div className="mission-orbit-footer">
      {demoMode && <button type="button" className="mission-simulate-button" onClick={simulateCompletion}>Simulate completion</button>}
    </div>
  </section>;
}
