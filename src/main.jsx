import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { AnimatePresence, motion } from "framer-motion";
import { createClient } from "@supabase/supabase-js";
import "./styles.css";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || "";
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || "";
const apiBase = (import.meta.env.VITE_ORCHESTRATOR_URL || "").replace(/\/$/, "") || window.location.origin;
const supabase = supabaseUrl && supabaseAnonKey ? createClient(supabaseUrl, supabaseAnonKey) : null;
const agents = [
  ["RESEARCHER", "source mapping", "#00ff66"],
  ["ARCHITECT", "plan synthesis", "#00e5ff"],
  ["BUILDER", "implementation", "#ffd166"],
  ["AUDITOR", "risk gate", "#ff6b6b"],
  ["MARKETER", "positioning", "#b892ff"],
  ["OPERATOR", "execution", "#4dd4ac"],
];
const skillLabels = {
  search_memory: "MEMORY",
  save_memory: "SAVE MEMORY",
  gmail_search: "GMAIL",
  compose_meta_prompt: "META HANDOFF",
};

function App() {
  const [session, setSession] = useState(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authMode, setAuthMode] = useState("sign-in");
  const [task, setTask] = useState("");
  const [logs, setLogs] = useState([{ type: "system", text: "Human-First AI OS ready. Authentication is required before orchestration." }]);
  const [running, setRunning] = useState(false);
  const [activeAgent, setActiveAgent] = useState("OPERATOR");
  const [telemetry, setTelemetry] = useState(null);
  const [error, setError] = useState("");
  const [skills, setSkills] = useState([]);
  const [selectedSkills, setSelectedSkills] = useState([]);

  useEffect(() => {
    if (!supabase) return undefined;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => setSession(nextSession));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (session) loadTelemetry();
  }, [session]);

  const identity = useMemo(() => session?.user?.email || "GUEST / LOCKED", [session]);

  async function authenticate(event) {
    event.preventDefault();
    setError("");
    if (!supabase) {
      setError("Configure VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY for authentication.");
      return;
    }
    const result = authMode === "sign-in" ? await supabase.auth.signInWithPassword({ email, password }) : await supabase.auth.signUp({ email, password });
    if (result.error) setError(result.error.message);
    else setLogs((items) => [...items, { type: "system", text: authMode === "sign-in" ? "Identity verified." : "Identity created. Check email confirmation if enabled." }]);
  }

  async function signOut() {
    if (supabase) await supabase.auth.signOut();
    setSession(null);
    setLogs((items) => [...items, { type: "system", text: "Session closed." }]);
  }

  async function loadTelemetry() {
    if (!session) return;
    const response = await fetch(`${apiBase}/api/telemetry`, { headers: { Authorization: `Bearer ${session.access_token}` } });
    const body = await response.json();
    if (response.ok) {
      setTelemetry(body);
      setSkills(body.skills || ["search_memory", "save_memory", "gmail_search", "compose_meta_prompt"]);
    }
  }

  function appendEvent(payload) {
    if (payload.type === "stage") setActiveAgent(payload.agent);
    if (payload.type === "skills") setSkills(payload.skills || []);
    if (payload.type === "stage" || payload.type === "result" || payload.type === "complete" || payload.type === "skills") setLogs((items) => [...items, { type: payload.type, text: payload.message || (payload.type === "skills" ? `Skills loaded: ${(payload.skills || []).join(", ")}` : "") }]);
    if (payload.skill?.text) setLogs((items) => [...items, { type: "skill", text: payload.skill.text }]);
    if (payload.type === "error") setError(payload.message);
  }

  async function runTask(event) {
    event.preventDefault();
    if (!task.trim() || !session || running) return;
    setRunning(true);
    setError("");
    setLogs((items) => [...items, { type: "user", text: task.trim() }]);
    const submittedTask = task.trim();
    setTask("");
    try {
      const response = await fetch(`${apiBase}/api/orchestrate?stream=1`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ task: submittedTask, skill_names: selectedSkills }),
      });
      if (!response.ok || !response.body) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || `HTTP ${response.status}`);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() || "";
        for (const eventBlock of events) {
          const line = eventBlock.split("\n").find((item) => item.startsWith("data: "));
          if (line) appendEvent(JSON.parse(line.slice(6)));
        }
      }
      await loadTelemetry();
    } catch (requestError) {
      setError(requestError.message);
      setLogs((items) => [...items, { type: "error", text: requestError.message }]);
    } finally {
      setRunning(false);
    }
  }

  function toggleSkill(skill) {
    setSelectedSkills((items) => items.includes(skill) ? items.filter((item) => item !== skill) : [...items, skill]);
  }

  return (
    <main className="shell">
      <header className="topbar">
        <div><span className="signal">●</span><span className="eyebrow"> HUMAN-FIRST AI OS / OKCOMPUTER GRID</span><h1>AGENT ORCHESTRATOR</h1></div>
        <div className="identity"><span>{identity}</span>{session ? <button onClick={signOut}>SIGN OUT</button> : <span className="locked">AUTH LOCKED</span>}</div>
      </header>
      <section className="hud"><div><span className="label">ROUTER</span><strong>{running ? "EXECUTING" : "STANDBY"}</strong></div><div><span className="label">MODEL PATH</span><strong>AI → OPENROUTER → GROQ</strong></div><div><span className="label">SKILLS</span><strong>{skills.length || "AUTO"} LOADED</strong></div><div><span className="label">TELEMETRY</span><strong>{telemetry?.requests ?? "—"} RUNS</strong></div></section>
      <div className="layout">
        <aside className="panel agents-panel"><div className="panel-title">SWARM / 06</div>{agents.map(([name, role, colour]) => <button className={`agent ${activeAgent === name ? "selected" : ""}`} key={name} onClick={() => setActiveAgent(name)}><span style={{ color: colour }}>◆</span><span><b>{name}</b><small>{role}</small></span><i>{running && activeAgent === name ? "RUN" : "IDLE"}</i></button>)}<div className="side-note">Human approval remains the release gate. No agent may publish or execute external actions without an authorised workflow.</div></aside>
        <section className="panel terminal-panel"><div className="panel-title">EXECUTION CONSOLE <span>/{activeAgent}</span></div><div className="skill-strip"><span className="label">SKILLS</span>{skills.map((skill) => <button type="button" className={`skill ${selectedSkills.includes(skill) ? "selected" : ""}`} key={skill} onClick={() => toggleSkill(skill)}>{skill}</button>)}</div><div className="terminal"><AnimatePresence initial={false}>{logs.map((log, index) => <motion.div initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} key={`${index}-${log.text}`} className={`log ${log.type}`}><span className="prompt">{log.type === "user" ? "YOU" : log.type === "error" ? "FAIL" : log.type.toUpperCase()}</span>{log.text}</motion.div>)}</AnimatePresence>{running && <div className="log stage"><span className="prompt">STREAM</span> awaiting agent output<span className="cursor">█</span></div>}</div><form className="command" onSubmit={runTask}><span>›</span><input value={task} onChange={(event) => setTask(event.target.value)} disabled={!session || running} placeholder={session ? "Describe the work to orchestrate..." : "Sign in to unlock orchestration..."} /><button disabled={!session || running || !task.trim()}>{running ? "RUNNING" : "EXECUTE"}</button></form>{error && <div className="error">{error}</div>}</section>
        <aside className="panel auth-panel">{session ? <><div className="panel-title">SESSION / VERIFIED</div><div className="auth-copy">Signed in as <strong>{identity}</strong>. The selected skill definitions are injected into the model context; external actions remain approval-gated.</div><button className="outline" onClick={loadTelemetry}>REFRESH TELEMETRY</button>{telemetry && <pre className="telemetry">{JSON.stringify(telemetry, null, 2)}</pre>}</> : <><div className="panel-title">IDENTITY / REQUIRED</div><form onSubmit={authenticate} className="auth-form"><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="operator@domain.tld" required /><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="password" minLength="8" required /><button>{authMode === "sign-in" ? "SIGN IN" : "CREATE IDENTITY"}</button></form><button className="text-button" onClick={() => setAuthMode(authMode === "sign-in" ? "sign-up" : "sign-in")}>{authMode === "sign-in" ? "Need an identity? Create one" : "Already registered? Sign in"}</button><p className="auth-copy">The browser never receives service keys or provider keys. The edge router verifies the user session before it can invoke an agent.</p></>}</aside>
      </div>
      <footer><span>WHITE-LABEL READY</span><span>SKILL REGISTRY ENABLED</span><span>HUMAN-IN-THE-LOOP</span><span>NO SECRETS IN CLIENT</span></footer>
    </main>
  );
}

createRoot(document.getElementById("root")).render(<App />);
