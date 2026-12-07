import React, { useEffect, useMemo, useRef, useState } from "react";
import { NavLink, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { Activity, Archive, Bell, CheckCircle2, ChevronDown, ClipboardList, FilePlus2, FileText, Gauge, LogOut, Menu, Scissors, Settings, ShieldCheck, Users } from "lucide-react";
import { supabase, configured } from "./lib/supabase";
import { createRequest, getMyRequests } from "./lib/requests";
import { adminUsers } from "./lib/adminUsers";
import productionOrders from "./data/productionOrders.json";
import * as XLSX from "xlsx";
import workshopsCatalog from "./data/workshops.json";
import companyLogo from "./assets/stfgroup-logo.webp";
import loginVideo from "./assets/login-plotter.mp4";

const STORAGE_KEY = "siget_requests_v1";
const USERS_KEY = "siget_users_v1";
const WORKSHOPS_KEY = "siget_workshops_v1";
const PRODUCTION_ORDERS_KEY = "siget_production_orders_v1";
const openCatalogDB = () => new Promise((resolve,reject) => {
  const request=indexedDB.open("SIGETCatalogs",1);
  request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains("catalogs"))request.result.createObjectStore("catalogs",{keyPath:"key"});};
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
});
const readProductionOrders = async () => {
  try {
    const db=await openCatalogDB();
    const saved=await new Promise((resolve,reject)=>{const tx=db.transaction("catalogs","readonly");const req=tx.objectStore("catalogs").get("productionOrders");req.onsuccess=()=>resolve(req.result?.data);req.onerror=()=>reject(req.error);});
    db.close();
    if(Array.isArray(saved)&&saved.length)return saved;
  } catch {}
  try { const saved=JSON.parse(localStorage.getItem(PRODUCTION_ORDERS_KEY)||"null");return Array.isArray(saved)&&saved.length?saved:productionOrders; }
  catch { return productionOrders; }
};
const saveProductionOrders = async data => {
  const db=await openCatalogDB();
  await new Promise((resolve,reject)=>{const tx=db.transaction("catalogs","readwrite");tx.objectStore("catalogs").put({key:"productionOrders",data});tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});
  db.close();
};
const defaultWorkshops = [...new Set([...workshopsCatalog, "STF GROUP S.A."])].sort((a,b)=>a.localeCompare(b,"es"));
const readWorkshops = () => { try { const saved=JSON.parse(localStorage.getItem(WORKSHOPS_KEY)||"[]"); return [...new Set([...defaultWorkshops,...(Array.isArray(saved)?saved:[])])].sort((a,b)=>a.localeCompare(b,"es")); } catch { return defaultWorkshops; } };
const DEMO_ADMIN = { id: "demo-admin", name: "Administrador SIGET", email: "admin@siget.local", password: "SIGET2026!", role: "Administrador" };
const readLocalUsers = () => { try { return JSON.parse(localStorage.getItem(USERS_KEY) || "[]"); } catch { return []; } };
const readLocalRequests = () => {
  try {
    const rows = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return rows.slice().sort((a,b)=>new Date(a.created_at)-new Date(b.created_at))
      .map((row,index)=>({...row, request_number:index+1})).reverse();
  } catch { return []; }
};
const writeLocalRequests = rows => localStorage.setItem(STORAGE_KEY, JSON.stringify(rows));

const menu = [
  // Inicio y gestión diaria de solicitudes
  ["Inicio", "/", Gauge],
  ["Nueva solicitud", "/nueva", FilePlus2],
  ["Solicitudes", "/solicitudes", ClipboardList],
  ["Aprobaciones de corte", "/aprobaciones-corte", ShieldCheck],
  ["Aprobaciones Escalado y Trazo", "/aprobaciones-plantillas", ClipboardList],
  ["Atención de trazos", "/trazador", Scissors],
  ["Historial", "/historial", Archive],
  // Seguimiento y análisis: módulos relacionados, agrupados
  ["Control operativo", "/control-operativo", Settings],
  ["Indicadores", "/indicadores", Activity],
  // Administración del sistema
  ["Usuarios", "/usuarios", Users],
  ["Datos", "/datos", Archive]
];

function App() {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [profileRetry, setProfileRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [demoRole, setDemoRole] = useState("Administrador");
  const [demoMode, setDemoMode] = useState(false);
  const [demoUserName, setDemoUserName] = useState("Administrador SIGET");
  const [demoUserArea, setDemoUserArea] = useState("");
  const [demoWorkshopName, setDemoWorkshopName] = useState("");
  const [demoCanSwitchRoles, setDemoCanSwitchRoles] = useState(false);
  const [demoUsers, setDemoUsers] = useState(readLocalUsers);
  const [localRequests, setLocalRequests] = useState(readLocalRequests);
  function saveLocalRequest(payload, requesterName) {
    const nextNumber = Math.max(0, ...localRequests.map(r=>Number(r.request_number)||0)) + 1;
    const row = { ...payload, id: crypto.randomUUID(), request_number: nextNumber, status: "pendiente_aprobacion",
      created_at: new Date().toISOString(), requester_name: requesterName || "Usuario de prueba", events: [{type:"creada",at:new Date().toISOString()}] };
    const next = [row, ...localRequests]; setLocalRequests(next); writeLocalRequests(next); return row;
  }
  function updateLocalRequest(id, patch, event) {
    const next = localRequests.map(r => r.id === id ? {...r,...patch,updated_at:new Date().toISOString(),
      events:[...(r.events||[]),{...event,at:new Date().toISOString()}]} : r);
    setLocalRequests(next); writeLocalRequests(next);
  }
  useEffect(() => {
    if (!configured) { setLoading(false); return; }

    // Coordinación de pestañas: la sesión de Supabase se comparte entre pestañas
    // del mismo navegador. Cada pestaña mantiene una marca propia en sessionStorage.
    const TAB_KEY = "siget_active_tab_id";
    const REGISTRY_KEY = "siget_active_tabs_v1";
    const CLOSE_PENDING_KEY = "siget_last_tab_closed_v1";
    const SESSION_MARKER_KEY = "siget_browser_session_active_v1";
    const HEARTBEAT_MS = 10000;
    const TAB_TTL_MS = 90000;
    const now = Date.now();

    const readRegistry = () => {
      try {
        const value = JSON.parse(localStorage.getItem(REGISTRY_KEY) || "{}");
        return value && typeof value === "object" ? value : {};
      } catch { return {}; }
    };
    const writeRegistry = value => {
      try { localStorage.setItem(REGISTRY_KEY, JSON.stringify(value)); } catch {}
    };
    const pruneRegistry = value => {
      const currentTime = Date.now();
      return Object.fromEntries(
        Object.entries(value).filter(([, stamp]) => Number(stamp) && currentTime - Number(stamp) < TAB_TTL_MS)
      );
    };

    let tabId = "";
    try { tabId = sessionStorage.getItem(TAB_KEY) || ""; } catch {}
    let registry = pruneRegistry(readRegistry());
    const navigationType = performance.getEntriesByType("navigation")[0]?.type || "navigate";
    const wasInitializedInThisTab = (() => {
      try { return sessionStorage.getItem(`${TAB_KEY}_ready`) === "1"; } catch { return false; }
    })();
    const idIsAlreadyActive = Boolean(tabId && registry[tabId]);
    const sameTabReload = Boolean(wasInitializedInThisTab && navigationType === "reload");

    // Algunos navegadores copian sessionStorage al duplicar una pestaña.
    // Una pestaña duplicada no es una recarga: recibe un identificador nuevo.
    if (!tabId || (idIsAlreadyActive && !sameTabReload)) {
      tabId = (typeof crypto !== "undefined" && crypto.randomUUID)
        ? crypto.randomUUID()
        : `${now}-${Math.random().toString(36).slice(2)}`;
      try { sessionStorage.setItem(TAB_KEY, tabId); } catch {}
    }
    try { sessionStorage.setItem(`${TAB_KEY}_ready`, "1"); } catch {}

    // Si se cerró la última pestaña (o el navegador terminó abruptamente) y
    // después se abre una pestaña nueva, se invalida la sesión persistida.
    const noPreviousLiveTabs = Object.keys(registry).length === 0;
    const closeWasPending = localStorage.getItem(CLOSE_PENDING_KEY) === "1";
    const staleBrowserSession = noPreviousLiveTabs && localStorage.getItem(SESSION_MARKER_KEY) === "1" && !sameTabReload;
    const mustClearOldSession = (closeWasPending || staleBrowserSession) && !sameTabReload;
    let sessionCleanup = Promise.resolve();
    if (mustClearOldSession) {
      localStorage.removeItem(CLOSE_PENDING_KEY);
      localStorage.removeItem(SESSION_MARKER_KEY);
      // Limpiar la sesión anterior antes de consultar la sesión actual.
      try { sessionCleanup = supabase.auth.signOut({ scope: "local" }).catch(() => {}); } catch {}
    } else if (sameTabReload) {
      localStorage.removeItem(CLOSE_PENDING_KEY);
    }

    registry[tabId] = Date.now();
    writeRegistry(registry);
    let disposed = false;

    const heartbeat = () => {
      if (disposed) return;
      const current = pruneRegistry(readRegistry());
      current[tabId] = Date.now();
      writeRegistry(current);
    };
    const onPageHide = () => {
      const current = pruneRegistry(readRegistry());
      delete current[tabId];
      writeRegistry(current);
      if (Object.keys(current).length === 0) {
        // La marca síncrona permite completar el cierre en el siguiente arranque
        // incluso si el navegador interrumpe la petición de red al cerrar la pestaña.
        try { localStorage.setItem(CLOSE_PENDING_KEY, "1"); } catch {}
      }
    };
    const onVisibility = () => { if (document.visibilityState === "visible") heartbeat(); };
    const timer = window.setInterval(heartbeat, HEARTBEAT_MS);
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVisibility);

    sessionCleanup.then(() => supabase.auth.getSession()).then(({ data }) => {
      if (disposed) return;
      if (data.session) localStorage.setItem(SESSION_MARKER_KEY, "1");
      setSession(data.session);
      setLoading(false);
    }).catch(() => { if (!disposed) setLoading(false); });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, s) => {
      if (s) localStorage.setItem(SESSION_MARKER_KEY, "1");
      else localStorage.removeItem(SESSION_MARKER_KEY);
      setSession(s);
    });

    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisibility);
      listener.subscription.unsubscribe();
    };
  }, []);
  useEffect(() => {
    let cancelled = false;
    if (!session?.user || !configured) {
      setProfile(null);
      setProfileLoading(false);
      setProfileError("");
      return;
    }
    setProfileLoading(true);
    setProfileError("");
    const loadProfile = async () => {
      try {
        // Consultamos primero el perfil sin relaciones embebidas. Así evitamos
        // que PostgREST devuelva roles como null por metadatos de relación.
        const { data: profileData, error: profileQueryError } = await supabase
          .from("profiles")
          .select("id, full_name, role_id, area, workshop_name, active")
          .eq("id", session.user.id)
          .single();

        if (cancelled) return;
        if (profileQueryError || !profileData) {
          console.error("SIGET: error consultando profiles", profileQueryError);
          setProfile(null);
          setProfileError("No se encontró tu perfil en SIGET. Contacta al Administrador.");
          return;
        }
        if (profileData.active !== true) {
          setProfile(null);
          setProfileError("Tu cuenta está desactivada. Contacta al Administrador.");
          return;
        }

        // El rol se resuelve por role_id, que es el dato confirmado en la tabla.
        const { data: roleData, error: roleQueryError } = await supabase
          .from("roles")
          .select("id, name")
          .eq("id", profileData.role_id)
          .single();

        if (cancelled) return;
        if (roleQueryError || !roleData?.name) {
          console.error("SIGET: error consultando roles", roleQueryError, "role_id:", profileData.role_id);
          setProfile(null);
          setProfileError("No fue posible determinar tu rol en SIGET. Verifica los permisos de lectura de la tabla roles.");
          return;
        }

        setProfile({ ...profileData, roles: { name: roleData.name } });
        setProfileError("");
      } catch (loadError) {
        if (cancelled) return;
        console.error("SIGET: error inesperado cargando perfil", loadError);
        setProfile(null);
        setProfileError("Ocurrió un error al cargar tu perfil. Intenta nuevamente.");
      } finally {
        if (!cancelled) setProfileLoading(false);
      }
    };
    loadProfile();
    return () => { cancelled = true; };
  }, [session, profileRetry]);
  if (loading || (session && profileLoading)) return <div className="center">Cargando SIGET…</div>;
  if (session && profileError) return <div className="center"><div className="panel"><h2>Acceso no disponible</h2><p>{profileError}</p><button className="primary" onClick={() => { setProfileError(""); setProfileRetry(value => value + 1); }}>Reintentar</button></div></div>;
  if (!session && !demoMode) return <Login onLogin={(user) => { setDemoUserName(user.name); setDemoRole(user.role); setDemoUserArea(user.area||""); setDemoWorkshopName(user.workshop_name||""); setDemoCanSwitchRoles(user.role === "Administrador"); setDemoMode(true); }} users={demoUsers} />;
  const role = demoMode ? demoRole : (profile?.roles?.name || "Solicitante Corte");
  return <Shell role={role} userName={demoMode ? demoUserName : (profile?.full_name || session?.user?.email)}
    userArea={demoMode ? demoUserArea : (profile?.area||"")} workshopName={demoMode ? demoWorkshopName : (profile?.workshop_name||"")}
    onRoleChange={setDemoRole} demoMode={demoMode} canSwitchRoles={demoCanSwitchRoles}
    onLogout={async () => { if (configured) await supabase.auth.signOut(); setDemoMode(false); setSession(null); }}>
    <Routes>
      <Route path="/" element={<Dashboard role={role} rows={localRequests} />} />
      <Route path="/indicadores" element={(["Administrador","Trazador","Jefe de Escalado y Trazo"].includes(role)) ? <IndicatorsPage rows={localRequests} /> : <Navigate to="/" replace />} />
      <Route path="/nueva" element={(["Administrador","Solicitante Corte","Solicitante Patronaje","Auditor","Taller","Jefe de Escalado y Trazo"].includes(role)) ? <NewRequest onCreate={saveLocalRequest} demoMode={demoMode} requesterName={demoMode ? demoUserName : (profile?.full_name || session?.user?.email)} role={role} userArea={demoMode ? demoUserArea : (profile?.area||"")} workshopName={demoMode ? demoWorkshopName : (profile?.workshop_name||"")} /> : <Navigate to="/" replace />} />
      <Route path="/solicitudes" element={(["Administrador","Solicitante Corte","Solicitante Patronaje","Auditor","Taller","Jefe de Escalado y Trazo"].includes(role)) ? <RequestsPage rows={localRequests} history={false} requesterName={demoMode ? demoUserName : (profile?.full_name || session?.user?.email)} role={role} userArea={demoMode ? demoUserArea : (profile?.area||"")} workshopName={demoMode ? demoWorkshopName : (profile?.workshop_name||"")} /> : <Navigate to="/" replace />} />
      <Route path="/aprobaciones-corte" element={(["Administrador","Aprobador Corte"].includes(role)) ? <QueuePage title="Aprobaciones de corte" description="Solicitudes de Copias, Modificación y Piezas o Cambios pendientes de decisión." status="pendiente_aprobacion" approvalScope="corte" rows={localRequests} role={role} onUpdate={updateLocalRequest} userName={demoMode ? demoUserName : (profile?.full_name || session?.user?.email)} /> : <Navigate to="/" replace />} />
      <Route path="/aprobaciones-plantillas" element={(["Administrador","Jefe de Escalado y Trazo"].includes(role)) ? <QueuePage title="Aprobaciones Escalado y Trazo" description="Solicitudes de Patronaje y Plantillas pendientes de aprobación." status="pendiente_aprobacion" approvalScope="plantillas" rows={localRequests} role={role} onUpdate={updateLocalRequest} userName={demoMode ? demoUserName : (profile?.full_name || session?.user?.email)} /> : <Navigate to="/" replace />} />
      <Route path="/trazador" element={(["Administrador","Trazador","Jefe de Escalado y Trazo"].includes(role)) ? <QueuePage title="Atención de trazos" description="Solicitudes aprobadas pendientes de atención." status="pendiente_atencion" rows={localRequests} role={role} onUpdate={updateLocalRequest} userName={demoMode ? demoUserName : (profile?.full_name || session?.user?.email)} /> : <Navigate to="/" replace />} />
      <Route path="/historial" element={(["Administrador","Aprobador Corte","Trazador","Consulta"].includes(role)) ? <RequestsPage rows={localRequests} history role={role} /> : <Navigate to="/" replace />} />
      <Route path="/control-operativo" element={(["Administrador","Trazador","Jefe de Escalado y Trazo"].includes(role)) ? <OperationalPage rows={localRequests} /> : <Navigate to="/" replace />} />
      <Route path="/usuarios" element={role === "Administrador" ? <UsersPage role={role} users={demoUsers} onUsersChange={(next)=>{setDemoUsers(next);localStorage.setItem(USERS_KEY,JSON.stringify(next));}} /> : <Navigate to="/" replace />} />
      <Route path="/datos" element={role === "Administrador" ? <DataPage /> : <Navigate to="/" replace />} />
      <Route path="*" element={<Dashboard role={role} rows={localRequests} />} />
    </Routes>
  </Shell>;
}

function Login({ onLogin, users=[] }) {
  const [email, setEmail] = useState(""); const [password, setPassword] = useState(""); const [error, setError] = useState(""); const [showPassword,setShowPassword]=useState(false);
  async function submit(e) {
    e.preventDefault();
    if (!configured) {
      const normalized=email.trim().toLowerCase();
      const account=[DEMO_ADMIN,...users].find(u=>u.email.toLowerCase()===normalized && u.password===password && u.active!==false);
      if (account) onLogin(account);
      else setError("No se pudo iniciar sesión. Revisa el correo y la contraseña.");
      return;
    }
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setError("No fue posible iniciar sesión. Verifica tus credenciales.");
  }
  return <div className="login-wrap">
    <video className="login-video" autoPlay muted loop playsInline preload="metadata" aria-hidden="true">
      <source src={loginVideo} type="video/mp4" />
    </video>
    <div className="login-video-overlay" aria-hidden="true" />
    <form className="login-card" onSubmit={submit}>
    <div className="login-brand"><span>SIGET</span></div>
    <div className="login-identity-line"><div className="login-company-logo"><img src={companyLogo} alt="STF Group" /></div><p className="eyebrow">SISTEMA INTERNO DE GESTIÓN DE ESCALADO Y TRAZO</p></div><h1>Iniciar sesión</h1><p className="login-subtitle">Ingresa con tu cuenta para continuar</p>
    <label className="login-label">Correo electrónico<input type="email" autoComplete="username" placeholder="nombre@empresa.com" value={email} onChange={e=>setEmail(e.target.value)} required /></label>
    <label className="login-label">Contraseña<div className="password-wrap"><input type={showPassword?"text":"password"} autoComplete="current-password" placeholder="Ingresa tu contraseña" value={password} onChange={e=>setPassword(e.target.value)} required/><button type="button" className="password-toggle" onClick={()=>setShowPassword(v=>!v)}>{showPassword?"Ocultar":"Mostrar"}</button></div></label>
    {error && <p className="error login-error">{error}</p>}<button className="primary full login-submit">Entrar a SIGET</button>
    <p className="login-footer">Sistema de Gestión de Solicitudes</p>
  </form></div>;
}

function Shell({ children, role, userName, onLogout, onRoleChange, demoMode, canSwitchRoles }) {
  const [open, setOpen] = useState(false);
  const [expandedMenus,setExpandedMenus]=useState({"MENÚ PRINCIPAL":true,"SEGUIMIENTO Y ANÁLISIS":false,"ADMINISTRACIÓN DEL SISTEMA":false});
  const toggleMenu=(name)=>setExpandedMenus(current=>({...current,[name]:!current[name]}));
  const visible = menu.filter(([name]) => {
    if (name === "Usuarios" || name === "Datos") return role === "Administrador";
    if (name === "Aprobaciones de corte") return ["Administrador","Aprobador Corte"].includes(role);
    if (name === "Aprobaciones Escalado y Trazo") return ["Administrador","Jefe de Escalado y Trazo"].includes(role);
    if (role === "Jefe de Escalado y Trazo") return true;
    if (name === "Nueva solicitud") return ["Administrador","Solicitante Corte","Solicitante Patronaje","Auditor","Taller"].includes(role);
    if (name === "Solicitudes") return ["Administrador","Solicitante Corte","Solicitante Patronaje","Auditor","Taller"].includes(role);
    if (name === "Historial") return ["Administrador","Aprobador Corte","Trazador","Consulta"].includes(role);
    if (name === "Indicadores" || name === "Control operativo") return ["Administrador","Trazador"].includes(role);
    if (name === "Atención de trazos") return ["Administrador","Trazador"].includes(role);
    return true;
  });
  return <div className="app-shell">
    <aside className={open ? "sidebar open" : "sidebar"}>
      <div className="brand"><div className="brand-copy"><b>SIGET</b><small>Recepción y atención de solicitudes</small></div></div>
      <button type="button" className="nav-group-toggle" aria-expanded={!!expandedMenus["MENÚ PRINCIPAL"]} onClick={()=>toggleMenu("MENÚ PRINCIPAL")}><span>MENÚ PRINCIPAL</span><ChevronDown size={16}/></button>
      {expandedMenus["MENÚ PRINCIPAL"]&&<nav>{visible.filter(([,path])=>["/","/nueva","/solicitudes","/aprobaciones-corte","/aprobaciones-plantillas","/trazador","/historial"].includes(path)).map(([label,path,Icon])=><NavLink key={path} to={path} end={path==="/"} onClick={()=>setOpen(false)}><Icon size={18}/><span>{label}</span></NavLink>)}</nav>}
      {visible.some(([,path])=>["/control-operativo","/indicadores"].includes(path))&&<><button type="button" className="nav-group-toggle" aria-expanded={!!expandedMenus["SEGUIMIENTO Y ANÁLISIS"]} onClick={()=>toggleMenu("SEGUIMIENTO Y ANÁLISIS")}><span>SEGUIMIENTO Y ANÁLISIS</span><ChevronDown size={16}/></button>{expandedMenus["SEGUIMIENTO Y ANÁLISIS"]&&<nav>{visible.filter(([,path])=>["/control-operativo","/indicadores"].includes(path)).map(([label,path,Icon])=><NavLink key={path} to={path} onClick={()=>setOpen(false)}><Icon size={18}/><span>{label}</span></NavLink>)}</nav>}</>}
      {visible.some(([,path])=>["/usuarios","/datos"].includes(path))&&<><button type="button" className="nav-group-toggle" aria-expanded={!!expandedMenus["ADMINISTRACIÓN DEL SISTEMA"]} onClick={()=>toggleMenu("ADMINISTRACIÓN DEL SISTEMA")}><span>ADMINISTRACIÓN DEL SISTEMA</span><ChevronDown size={16}/></button>{expandedMenus["ADMINISTRACIÓN DEL SISTEMA"]&&<nav>{visible.filter(([,path])=>["/usuarios","/datos"].includes(path)).map(([label,path,Icon])=><NavLink key={path} to={path} onClick={()=>setOpen(false)}><Icon size={18}/><span>{label}</span></NavLink>)}</nav>}</>}
      <div className="sidebar-bottom"><span className="avatar">{(userName||"U").slice(0,1).toUpperCase()}</span><div className="user-meta"><b>{userName}</b><small>{role}</small></div><button className="icon-btn" title="Cerrar sesión" onClick={onLogout}><LogOut size={17}/></button></div>
    </aside>
    <main className="main"><header className="topbar"><button className="icon-btn mobile" onClick={()=>setOpen(!open)}><Menu/></button><div><span className="muted">Gestión interna</span><b> / Escalado y Trazo</b></div><div className="top-actions">{demoMode && canSwitchRoles ? <select className="role-select" value={role} onChange={e=>onRoleChange(e.target.value)}><option>Administrador</option><option>Solicitante Corte</option><option>Solicitante Patronaje</option><option>Aprobador Corte</option><option>Trazador</option><option>Consulta</option><option>Auditor</option><option>Taller</option><option>Jefe de Escalado y Trazo</option></select> : <span className="role-chip">{role}</span>}<Bell size={18}/></div></header><section className="content">{children}</section></main>
  </div>;
}

function PageTitle({ eyebrow="GESTIÓN", title, description, action }) {
  return <div className="page-title"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1><p className="muted">{description}</p></div>{action}</div>;
}
function Dashboard({ role }) {
  const descriptions = {
    Administrador: "Administra la recepción, aprobación y atención de las solicitudes de Escalado y Trazo, y supervisa el funcionamiento del sistema.",
     "Solicitante Corte": "Registra solicitudes de corte y consulta el estado de las solicitudes que has enviado.",
  "Solicitante Patronaje": "Registra solicitudes de Piezas o Cambios y Plantillas según las reglas de Patronaje.",
    "Aprobador Corte": "Revisa las solicitudes recibidas, consulta su información y registra la decisión de aprobación o rechazo.",
    Trazador: "Consulta las solicitudes aprobadas, organiza su atención y registra la finalización de los trabajos de trazo.",
    Consulta: "Consulta el historial de solicitudes y el estado de su gestión.",
    Auditor: "Registra solicitudes de Plantillas y consulta el estado de los requerimientos enviados.",
    Taller: "Registra solicitudes de Piezas o Cambios y consulta el estado de los requerimientos enviados.",
    "Jefe de Escalado y Trazo": "Supervisa la gestión de solicitudes, aprueba Plantillas, consulta aprobaciones de corte y coordina la atención de trazos."
  };
  return <>
    <PageTitle
      eyebrow="SISTEMA INTERNO DE GESTIÓN DE ESCALADO Y TRAZO"
      title="Recepción y atención de solicitudes"
      description={descriptions[role] || "Plataforma interna para gestionar solicitudes de Escalado y Trazo."}
    />
    <section className="panel home-intro">
      <div className="panel-head">
        <div>
          <h2>Gestión de solicitudes de principio a fin</h2>
          <p className="muted">SIGET centraliza la recepción, revisión, aprobación y atención de los requerimientos del área.</p>
        </div>
        <ClipboardList/>
      </div>
      <div className="home-process-grid">
        <article className="home-process-step">
          <span className="home-step-number">01</span>
          <div><b>Recepción</b><p>Se registra la solicitud con su OP, referencia, proceso y la información necesaria para gestionarla.</p></div>
        </article>
        <article className="home-process-step">
          <span className="home-step-number">02</span>
          <div><b>Revisión y aprobación</b><p>El aprobador revisa los datos y define si la solicitud continúa o es rechazada.</p></div>
        </article>
        <article className="home-process-step">
          <span className="home-step-number">03</span>
          <div><b>Atención de trazo</b><p>Las solicitudes aprobadas pasan a la bandeja de atención para su ejecución y registro.</p></div>
        </article>
        <article className="home-process-step">
          <span className="home-step-number">04</span>
          <div><b>Seguimiento e historial</b><p>El sistema conserva el estado y el historial para facilitar la consulta y el seguimiento.</p></div>
        </article>
      </div>
    </section>
    <section className="home-purpose">
      <div className="home-purpose-icon"><ShieldCheck size={20}/></div>
      <div><b>Información organizada y seguimiento claro</b><p>Los módulos disponibles se habilitan de acuerdo con el rol de cada usuario. Utiliza el menú lateral para acceder a las funciones asignadas.</p></div>
    </section>
  </>;
}

function Stat({ label, value, icon: Icon }) { return <div className="stat-card"><div className="stat-icon"><Icon size={19}/></div><span>{label}</span><strong>{value}</strong><small>Se calculará con datos reales</small></div>; }

const sizes = ["4","6","8","10","12","14","16","18","20"];
const sizeLabels = {"4":"XXS","6":"XS","8":"S","10":"M","12":"L","14":"XL","16":"XXL","18":"XXXL","20":"XXXXL"};
const ALL_SIZES = "Todas las tallas";
const formatSizes = values => values?.includes(ALL_SIZES) ? ALL_SIZES : (values||[]).map(value => `${value} (${sizeLabels[value] || ""})`).join(", ");
const newMarked = () => ({ id: crypto.randomUUID(), marcada:"", copies:1, width:"", widthOld:"", widthNew:"" });
const newPiece = () => ({ id: crypto.randomUUID(), piece:"", selectedSizes:[] });

function NewRequest({ onCreate, demoMode, requesterName, role, userArea="", workshopName="" }) {
  const [type,setType]=useState(role==="Auditor"?"Plantillas":["Taller","Solicitante Patronaje"].includes(role)?"Piezas o Cambios":"Copias");
  useEffect(()=>{
    if(role==="Auditor") setType("Plantillas");
    else if(role==="Taller") setType("Piezas o Cambios");
    else if(role==="Solicitante Patronaje") setType(current=>["Piezas o Cambios","Plantillas"].includes(current)?current:"Piezas o Cambios");
    else setType(current=>allowedProcessTypes.includes(current)?current:"Copias");
  },[role]);
  const allowedProcessTypes=["Copias","Modificación","Piezas o Cambios","Plantillas"];
  const [markedRows,setMarkedRows]=useState([newMarked()]);
  const [pieces,setPieces]=useState([newPiece()]);
  const templateOptions=["Plantilla de confección","Plantilla de bordado","Plantilla de ubicación","Plantilla de aplique","Plantilla de insumo","Plantilla de refile","Plantilla de laser"];
  const [templateRows,setTemplateRows]=useState([{id:crypto.randomUUID(),template_type:"",selectedSizes:[]}]);
  const restrictedRequester=["Taller","Solicitante Patronaje"].includes(role);
  const allowedTypes=role==="Auditor"?["Plantillas"]:["Taller","Solicitante Patronaje"].includes(role)?["Piezas o Cambios","Plantillas"]:["Copias","Modificación","Piezas o Cambios","Plantillas"];
  const [justification,setJustification]=useState("");
  const [workshop,setWorkshop]=useState(workshopName||"");
  useEffect(()=>{ if(userArea==="Taller" && workshopName) setWorkshop(workshopName); },[userArea,workshopName]);
  const [modificationWidthOld,setModificationWidthOld]=useState("");
  const [modificationWidthNew,setModificationWidthNew]=useState("");
  const [copiesWidth,setCopiesWidth]=useState("");
  const [op,setOp]=useState("");
  const [productionOrderCatalog,setProductionOrderCatalog]=useState(productionOrders);
  useEffect(()=>{let active=true;readProductionOrders().then(rows=>{if(active)setProductionOrderCatalog(rows);});return()=>{active=false;};},[]);
  const [noOp,setNoOp]=useState(false);
  const [reference,setReference]=useState("");
  const [suggestionsOpen,setSuggestionsOpen]=useState(false);
  const opMatches = useMemo(() => {
    const q = op.trim().toUpperCase();
    if (!q) return [];
    return productionOrderCatalog.filter(item => item.op.toUpperCase().includes(q)).slice(0,8);
  }, [op,productionOrderCatalog]);
  const [referenceState,setReferenceState]=useState("idle");
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);

  function changeType(next) {
    if(role==="Auditor" && next!=="Plantillas") return;
    if(role==="Taller" && !["Piezas o Cambios","Plantillas"].includes(next)) return;
    if(role==="Solicitante Patronaje" && !["Piezas o Cambios","Plantillas"].includes(next)) return;
    if(!allowedTypes.includes(next)) return;
    setType(next);
    setMarkedRows([newMarked()]);
    setPieces([newPiece()]);
    setTemplateRows([{id:crypto.randomUUID(),template_type:"",selectedSizes:[]}]);
    setOp(""); setNoOp(false); setReference(""); setReferenceState("idle"); setSuggestionsOpen(false);
    setMessage("");
  }
  function updateMarked(id,key,value) {
    setMarkedRows(rows=>rows.map(row=>row.id===id?{...row,[key]:value}:row));
  }
  function addMarked() { setMarkedRows(rows=>[...rows,newMarked()]); }
  function removeMarked(id) { setMarkedRows(rows=>rows.length>1?rows.filter(row=>row.id!==id):rows); }
  function updatePiece(id,key,value) {
    setPieces(rows=>rows.map(row=>row.id===id?{...row,[key]:value}:row));
  }
  function togglePieceSize(id,size) {
    setPieces(rows=>rows.map(row=>{
      if(row.id!==id) return row;
      const current=row.selectedSizes.filter(x=>x!==ALL_SIZES);
      if(current.includes(size)) return {...row,selectedSizes:current.filter(x=>x!==size)};
      const maxSizes=role==="Solicitante Patronaje"?1:role==="Taller"?2:Infinity;
      if(current.length>=maxSizes) return row;
      return {...row,selectedSizes:[...current,size]};
    }));
  }
  function addPiece() {
    if(restrictedRequester && pieces.length>=2) return;
    setPieces(rows=>[...rows,newPiece()]);
  }
  function removePiece(id) { setPieces(rows=>rows.length>1?rows.filter(row=>row.id!==id):rows); }
  function updateTemplate(id,key,value) { setTemplateRows(rows=>rows.map(row=>row.id===id?{...row,[key]:value}:row)); }
  function toggleTemplateSize(id,size) { setTemplateRows(rows=>rows.map(row=>row.id===id?{...row,selectedSizes:row.selectedSizes.includes(ALL_SIZES)?[size]:row.selectedSizes.includes(size)?row.selectedSizes.filter(x=>x!==size):[...row.selectedSizes,size]}:row)); }
  function addTemplate() { setTemplateRows(rows=>[...rows,{id:crypto.randomUUID(),template_type:"",selectedSizes:[]}]); }
  function removeTemplate(id) { setTemplateRows(rows=>rows.length>1?rows.filter(row=>row.id!==id):rows); }

  function selectProductionOrder(item) {
    setOp(item.op);
    setReference(item.reference || "");
    setReferenceState(item.reference ? "found" : "missing_reference");
    setSuggestionsOpen(false);
  }

  function lookupReference(value) {
    const normalized = value.trim().toUpperCase();
    if (!normalized) {
      setReference("");
      setReferenceState("idle");
      setSuggestionsOpen(false);
      return;
    }
    const exact = productionOrderCatalog.find(item => item.op.toUpperCase() === normalized);
    if (exact) {
      selectProductionOrder(exact);
      return;
    }
    setReference("");
    setReferenceState("not_found");
    setSuggestionsOpen(true);
  }

  async function submit(e) {
    e.preventDefault(); setMessage(""); setBusy(true);
    try {
      const approvalTarget = type==="Piezas o Cambios" && ["Taller","Solicitante Patronaje"].includes(role) ? "jefe" : (type==="Plantillas" ? "jefe" : "corte");
      const details = {
        requester_area: userArea || "",
        justification: justification.trim(),
        ...(type==="Piezas o Cambios" ? { approval_target:approvalTarget } : {}),
        ...(type==="Plantillas" ? { approval_target:"jefe" } : {}),
        ...(type==="Plantillas" ? { workshop:workshop.trim(), templates:templateRows.map(({template_type,selectedSizes})=>({template_type,sizes:selectedSizes})) } :
          type==="Piezas o Cambios" ? { workshop:workshop.trim(), pieces:pieces.map(({piece,selectedSizes})=>({piece:piece.trim(),sizes:selectedSizes})) } :
          { marked_items:markedRows.map(({marcada,copies})=>({marcada:marcada.trim(),copies:Number(copies)})),
            ...(type==="Copias"?{width:copiesWidth}:{}),
            ...(type==="Modificación"?{width_actual:modificationWidthOld,width_nuevo:modificationWidthNew}:{}) })
      };
      let row;
      if (demoMode) {
        row = onCreate({requester_area:userArea||"", type, op:noOp?"SIN OP":op.trim(), reference:reference || null, details:{...details,...(noOp?{no_op:true}:{})}}, requesterName);
        setMessage(`Solicitud #${row.request_number} creada correctamente. Guardada en este navegador.`);
      } else {
        row = await createRequest({requester_area:userArea||"", type, op:noOp?"SIN OP":op.trim(), reference:reference || null, details:{...details,...(noOp?{no_op:true}:{})}});
        setMessage(`Solicitud ${row.request_number} creada correctamente.`);
      }
      setOp(""); setNoOp(false); setReference(""); setReferenceState("idle"); setSuggestionsOpen(false); setMarkedRows([newMarked()]); setPieces([newPiece()]); setTemplateRows([{id:crypto.randomUUID(),template_type:"",selectedSizes:[]}]);
      setJustification(""); setWorkshop(userArea==="Taller"?(workshopName||""):"");
      setModificationWidthOld(""); setModificationWidthNew(""); setCopiesWidth("");
    } catch(err) { setMessage(err.message || "No fue posible guardar la solicitud."); }
    finally { setBusy(false); }
  }

  return <><PageTitle eyebrow="NUEVA SOLICITUD" title="Crear solicitud" description="Completa la información del proceso que necesitas gestionar."/>
    <form className="panel form-panel" onSubmit={submit}>
      <div className="field"><label>Tipo de solicitud</label><div className="type-grid">{allowedTypes.map(t=><button type="button" key={t} className={type===t?"type-option selected":"type-option"} onClick={()=>changeType(t)}>{t}</button>)}</div></div>
      <div className="form-grid">
        <Field label="Número de OP">
          {role==="Solicitante Patronaje" && <button type="button" className={noOp?"no-op-toggle is-active":"no-op-toggle"} onClick={()=>{setNoOp(v=>!v);setOp("");setReference("");setReferenceState("idle");setSuggestionsOpen(false);}}>{noOp?"SIN OP · Activado":"SIN OP"}</button>}
          {!noOp && <div className="op-search">
            <input required value={op} autoComplete="off" onFocus={()=>setSuggestionsOpen(true)}
              onChange={e=>{setOp(e.target.value);setReference("");setReferenceState("idle");setSuggestionsOpen(true);}}
              onBlur={()=>setTimeout(()=>setSuggestionsOpen(false),160)}
              onKeyDown={e=>{if(e.key==="Enter" && opMatches.length){e.preventDefault();selectProductionOrder(opMatches[0]);}}}
              placeholder="Escribe la OP para buscar…"/>
            {suggestionsOpen && op.trim() && opMatches.length>0 && <div className="op-suggestions">
              {opMatches.map(item=><button type="button" key={item.op} className="op-suggestion" onMouseDown={e=>e.preventDefault()} onClick={()=>selectProductionOrder(item)}>
                <strong>{item.op}</strong><span>Referencia: {item.reference || "Sin referencia"}</span>
              </button>)}
            </div>}
          </div>}
          {noOp && <small className="muted">La solicitud se registrará sin OP.</small>}
          {!noOp && <><small className="muted">Busca por número de OP y selecciona la coincidencia correcta.</small>
          {referenceState==="not_found" && <small className="error">No se encontró esa OP en el catálogo cargado.</small>}</>}
        </Field>
        <Field label="Referencia">
          <input required value={reference} readOnly={!noOp} onChange={e=>setReference(e.target.value)} placeholder={noOp?"Digita la referencia":"Se completa al seleccionar la OP"}/>
          {referenceState==="found" && <small className="success inline-message">Referencia encontrada.</small>}
          {referenceState==="missing_reference" && <small className="error">La OP existe en el catálogo, pero no tiene referencia registrada.</small>}
        </Field>
      </div>
      {type==="Piezas o Cambios" && <div className="form-grid">
        <Field label="Taller">
          {userArea==="Taller" && workshopName
            ? <input value={workshopName} readOnly aria-readonly="true"/>
            : <WorkshopPicker value={workshop} onChange={setWorkshop} placeholder="Buscar taller por nombre..."/>}
          <small className="muted">Si la solicitud no involucra un taller externo, selecciona STF GROUP S.A.</small>
        </Field>
      </div>}

      {type==="Plantillas" && <div className="form-grid">
        <Field label="Taller">
          {userArea==="Taller" && workshopName
            ? <input value={workshopName} readOnly aria-readonly="true"/>
            : <WorkshopPicker value={workshop} onChange={setWorkshop} placeholder="Buscar taller por nombre..."/>}
          <small className="muted">Si la solicitud no involucra un taller externo, selecciona STF GROUP S.A.</small>
        </Field>
      </div>}
      {type==="Plantillas" && <div className="repeat-section">
        <div className="repeat-heading"><div><h3>Plantillas solicitadas</h3><p className="muted">Selecciona uno o varios tipos de plantilla y las tallas requeridas para cada una.</p></div><button type="button" className="secondary add-btn" onClick={addTemplate}>+ Agregar plantilla</button></div>
        {templateRows.map((row,index)=><div className="repeat-card template-repeat-card" key={row.id}>
          <div className="repeat-card-head template-repeat-head"><b><span className="repeat-counter">{String(index+1).padStart(2,"0")}</span> Plantilla {index+1}</b>{templateRows.length>1&&<button type="button" className="remove-btn" onClick={()=>removeTemplate(row.id)}>Eliminar</button>}</div>
          <Field label="Tipo de plantilla"><select required value={row.template_type} onChange={e=>updateTemplate(row.id,"template_type",e.target.value)}><option value="">Selecciona una plantilla</option>{templateOptions.map(x=><option key={x}>{x}</option>)}</select></Field>
          <div className="field"><div className="field-label-row"><label>Tallas</label><button type="button" className="all-sizes-btn" onClick={()=>updateTemplate(row.id,"selectedSizes",row.selectedSizes.includes(ALL_SIZES)?[]:[ALL_SIZES])}>{row.selectedSizes.includes(ALL_SIZES)?"Quitar todas":"Todas las tallas"}</button></div><div className="sizes template-sizes">{sizes.map(size=><label key={size} className={row.selectedSizes.includes(size)?"size selected":"size"}><input type="checkbox" checked={row.selectedSizes.includes(ALL_SIZES)||row.selectedSizes.includes(size)} onChange={()=>toggleTemplateSize(row.id,size)}/>{size} · {sizeLabels[size]}</label>)}</div><small className="muted">Selecciona una o varias tallas para esta plantilla.</small></div>
        </div>)}
        {templateRows.some(row=>!row.template_type||row.selectedSizes.length===0)&&<p className="hint">Cada plantilla debe tener un tipo y al menos una talla.</p>}
      </div>}
      {type!=="Piezas o Cambios" && type!=="Plantillas" && <div className="repeat-section">
        <div className="repeat-heading"><div><h3>Marcadas solicitadas</h3><p className="muted">Agrega todas las marcadas necesarias. Cada una tendrá su propia cantidad de copias{type==="Copias"?", y su ancho":"."}</p></div><button type="button" className="secondary add-btn" onClick={addMarked}>+ Agregar marcada</button></div>
        {markedRows.map((row,index)=><div className="repeat-card" key={row.id}>
          <div className="repeat-card-head"><b><span className="repeat-counter">{String(index+1).padStart(2,"0")}</span> Marcada {index+1}</b>{markedRows.length>1&&<button type="button" className="remove-btn" onClick={()=>removeMarked(row.id)}>Eliminar</button>}</div>
          <div className="form-grid">
            <Field label="Marcada"><input required value={row.marcada} onChange={e=>updateMarked(row.id,"marcada",e.target.value)} placeholder="Nombre o código de la marcada"/></Field>
            <Field label="Número de copias"><input type="number" min="1" required value={row.copies} onChange={e=>updateMarked(row.id,"copies",e.target.value)}/></Field>
          </div>
        </div>)}
        {type==="Copias" && <div className="form-grid extra-fields">
          <Field label="Ancho (común a todas las marcadas)"><input required value={copiesWidth} onChange={e=>setCopiesWidth(e.target.value)} placeholder="Ancho solicitado"/></Field>
        </div>}
      </div>}

      {type==="Piezas o Cambios" && <div className="repeat-section">
        <div className="repeat-heading"><div><h3>Piezas a modificar</h3><p className="muted">Agrega varias piezas y selecciona una o más tallas para cada una.</p></div>{(!restrictedRequester || pieces.length<2)&&<button type="button" className="secondary add-btn" onClick={addPiece}>+ Agregar pieza</button>}</div>
        {pieces.map((row,index)=><div className="repeat-card" key={row.id}>
          <div className="repeat-card-head"><b><span className="repeat-counter">{String(index+1).padStart(2,"0")}</span> Pieza {index+1}</b>{pieces.length>1&&<button type="button" className="remove-btn" onClick={()=>removePiece(row.id)}>Eliminar</button>}</div>
          <div className="field"><label>Nombre de la pieza</label><input required value={row.piece} onChange={e=>updatePiece(row.id,"piece",e.target.value)} placeholder="Nombre de la pieza"/></div>
          <div className="field"><div className="field-label-row"><label>Tallas involucradas</label>{!restrictedRequester&&<button type="button" className="all-sizes-btn" onClick={()=>setPieces(rows=>rows.map(piece=>piece.id===row.id?{...piece,selectedSizes:piece.selectedSizes.includes(ALL_SIZES)?[]:[ALL_SIZES]}:piece))}>{row.selectedSizes.includes(ALL_SIZES)?"Quitar todas":"Todas las tallas"}</button>}</div><div className="sizes">{sizes.map(size=><label key={size} className={row.selectedSizes.includes(size)?"size selected":"size"}><input type="checkbox" checked={row.selectedSizes.includes(ALL_SIZES)||row.selectedSizes.includes(size)} onChange={()=>togglePieceSize(row.id,size)}/>{size} · {sizeLabels[size]}</label>)}</div><small className="muted">{role==="Solicitante Patronaje"?"Puedes seleccionar una sola talla para esta pieza.":role==="Taller"?"Puedes seleccionar máximo dos tallas para esta pieza.":"Selecciona una o varias tallas para esta pieza."}</small></div>
        </div>)}
        {restrictedRequester&&<p className="hint">Este rol puede solicitar máximo dos piezas por solicitud. {role==="Solicitante Patronaje"?"Cada pieza permite una sola talla.":"Cada pieza permite máximo dos tallas."}</p>}
        {pieces.some(row=>row.selectedSizes.length===0) && <p className="hint">Cada pieza debe tener al menos una talla seleccionada.</p>}
      </div>}

      {type==="Modificación" && <div className="form-grid extra-fields">
        <Field label="Ancho actual (común a todas las marcadas)"><input required value={modificationWidthOld} onChange={e=>setModificationWidthOld(e.target.value)} placeholder="Ancho actual"/></Field>
        <Field label="Ancho nuevo (común a todas las marcadas)"><input required value={modificationWidthNew} onChange={e=>setModificationWidthNew(e.target.value)} placeholder="Ancho nuevo"/></Field>
      </div>}
      <div className="field extra-fields"><label>Justificación</label><textarea required rows="3" value={justification} onChange={e=>setJustification(e.target.value)} placeholder="Explica el motivo de la solicitud"/></div>
      {message && <div className={message.includes("creada")?"success":"error-box"}>{message}</div>}
      <div className="form-actions"><button className="primary" disabled={busy || ((type==="Piezas o Cambios" || type==="Plantillas") && !workshop.trim()) || ((type==="Piezas o Cambios" && pieces.some(row=>row.selectedSizes.length===0)) || (type==="Plantillas" && templateRows.some(row=>!row.template_type||row.selectedSizes.length===0)))}>{busy?"Guardando…":"Enviar solicitud"}</button></div>
    </form></>;
}
function WorkshopPicker({value,onChange,placeholder="Buscar taller...",disabled=false}) {
  const [open,setOpen]=useState(false);
  const [query,setQuery]=useState(value||"");
  useEffect(()=>setQuery(value||""),[value]);
  const matches=useMemo(()=>{
    const q=query.trim().toLocaleLowerCase("es");
    const catalog=readWorkshops();
    if(!q) return catalog.slice(0,8);
    return catalog.filter(item=>item.toLocaleLowerCase("es").includes(q)).slice(0,8);
  },[query]);
  function choose(item){onChange(item);setQuery(item);setOpen(false);}
  return <div className="op-search">
    <input value={query} disabled={disabled} placeholder={placeholder} autoComplete="off"
      onFocus={()=>setOpen(true)}
      onChange={e=>{setQuery(e.target.value);onChange("");setOpen(true);}}
      onBlur={()=>setTimeout(()=>setOpen(false),160)}
      onKeyDown={e=>{if(e.key==="Enter"&&matches.length){e.preventDefault();choose(matches[0]);}if(e.key==="Escape")setOpen(false);}}/>
    {open&&!disabled&&matches.length>0&&<div className="op-suggestions">{matches.map(item=><button type="button" className="op-suggestion" key={item} onMouseDown={e=>e.preventDefault()} onClick={()=>choose(item)}><strong>{item}</strong></button>)}</div>}
    {open&&!disabled&&query.trim()&&matches.length===0&&<div className="op-suggestions"><span className="op-suggestion">No se encontraron talleres.</span></div>}
  </div>;
}
function Field({label,children}) { return <div className="field"><label>{label}</label>{children}</div>; }

function RequestsPage({history=false, rows=[], requesterName, role}) {
  const visibleRows = history ? rows : (role === "Administrador" ? rows : rows.filter(r => (r.requester_name||"") === requesterName));
  return <><PageTitle eyebrow={history?"CONSULTA":"SEGUIMIENTO"} title={history?"Historial de solicitudes":"Mis solicitudes"} description="Consulta solicitudes, estados y fechas de actualización."/>
    <div className="panel table-panel"><div className="table-wrap"><table><thead><tr><th>Solicitud</th><th>Proceso</th><th>OP</th><th>Referencia</th><th>Taller</th><th>Estado</th><th>Fecha</th></tr></thead><tbody>{visibleRows.length?visibleRows.map(r=><tr key={r.id}><td>#{r.request_number}</td><td><ProcessTag type={r.type}/></td><td>{r.op}</td><td>{r.reference||"Pendiente"}</td><td>{["Piezas o Cambios","Plantillas"].includes(r.type)?(r.details?.workshop||"—"):"—"}</td><td><Status value={r.status}/></td><td>{new Date(r.created_at).toLocaleDateString("es-CO")}</td></tr>):<tr><td colSpan="7" className="table-empty">{history?"Todavía no hay solicitudes registradas.":"Aún no has creado solicitudes."}</td></tr>}</tbody></table></div></div></>;
}
function ProcessTag({type}) {
  const labels={Copias:"COPIAS", "Modificación":"MODIFICACIÓN", "Piezas o Cambios":"PIEZAS O CAMBIOS", Plantillas:"PLANTILLAS"};
  return <span className={`process-tag process-${type?.toLowerCase().replace("ó","o").replaceAll(" ","-")}`}>{labels[type]||type||"SIN PROCESO"}</span>;
}
function QueuePage({title,description,status,approvalScope,rows=[],role,onUpdate,userName}) {
  const [comment,setComment]=useState({});
  const [paperLengths,setPaperLengths]=useState({});
  const allowed = status==="pendiente_aprobacion"
    ? (approvalScope==="corte" ? ["Administrador","Aprobador Corte"].includes(role) : ["Administrador","Jefe de Escalado y Trazo"].includes(role))
    : ["Administrador","Trazador","Jefe de Escalado y Trazo"].includes(role);
  const canDecide = r => role==="Administrador"
    || (role==="Aprobador Corte" && approvalScope==="corte" && r.type!=="Plantillas")
    || (role==="Jefe de Escalado y Trazo" && approvalScope==="plantillas" && (r.type==="Plantillas" || (r.type==="Piezas o Cambios" && r.details?.approval_target==="jefe")));
  const filtered=rows
    .filter(r=>status==="pendiente_atencion" ? ["pendiente_atencion","en_proceso"].includes(r.status) : r.status===status)
    .filter(r=>{
      if(status!=="pendiente_aprobacion") return true;
      if(approvalScope==="corte") return ["Copias","Modificación"].includes(r.type) || (r.type==="Piezas o Cambios" && r.details?.approval_target!=="jefe");
      if(approvalScope==="plantillas") return r.type==="Plantillas" || (r.type==="Piezas o Cambios" && r.details?.approval_target==="jefe");
      return false;
    })
    .sort((a,b)=>new Date(a.created_at||0)-new Date(b.created_at||0));
  return <><PageTitle eyebrow="BANDEJA DE TRABAJO" title={title} description={description}/>{!allowed&&<div className="notice">Cambia al perfil correspondiente en el selector de demostración para probar esta bandeja.</div>}
    <div className="queue-list">{filtered.length?filtered.map(r=><article className="panel queue-card" key={r.id}>
      <div className="queue-card-head"><div><span className="request-number">SOLICITUD #{r.request_number}</span><ProcessTag type={r.type}/></div><Status value={r.status}/></div>
      <div className="queue-meta"><span><b>OP:</b> {r.op||"—"}</span><span><b>Referencia:</b> {r.reference||"Pendiente"}</span><span><b>Solicitante:</b> {r.requester_name||r.requester?.full_name||r.requester?.email||"Usuario no identificado"}</span>{["Piezas o Cambios","Plantillas"].includes(r.type)&&<span><b>Taller:</b> {r.details?.workshop||"—"}</span>}</div>
      <div className="queue-justification"><b>Justificación</b><p>{r.details?.justification||"Sin justificación registrada"}</p></div>
      <div className="line-items"><b>{r.type==="Piezas o Cambios"?"Piezas solicitadas":r.type==="Plantillas"?"Plantillas solicitadas":"Marcadas solicitadas"}</b>
        {r.type==="Plantillas" ? <div className="item-grid">{(r.details?.templates||[]).map((x,i)=><div className="item-line" key={i}><b>{x.template_type||`Plantilla ${i+1}`}</b><span>Tallas: {formatSizes(x.sizes)||"—"}</span></div>)}</div> : r.type==="Piezas o Cambios" ? <div className="item-grid">{(r.details?.pieces||[]).map((x,i)=><div className="item-line" key={i}><b>{x.piece||`Pieza ${i+1}`}</b><span>Tallas: {formatSizes(x.sizes)||"—"}</span></div>)}</div> : <><div className="item-grid">{(r.details?.marked_items||[]).map((x,i)=>{
          const lengthValue=paperLengths[r.id]?.[i] ?? x.print_length_m ?? "";
          const meters=(Number(lengthValue)||0)*(Number(x.copies)||0);
          return <div className="item-line modification-paper-line" key={i}>
            <div><b>{x.marcada||`Marcada ${i+1}`}</b><span>{x.copies} copias</span></div>
            {status==="pendiente_atencion" && r.type==="Modificación" ? <div className="paper-calc">
              <label>Largo por marcada (metros)
                <input type="number" min="0" step="0.01" placeholder="Ej. 1.25"
                  value={lengthValue}
                  onChange={e=>setPaperLengths(prev=>({...prev,[r.id]:{...(prev[r.id]||{}),[i]:e.target.value}}))}/>
              </label>
              <strong>{(Number.isFinite(meters)?meters:0).toFixed(2)} m de papel</strong>
            </div> : null}
          </div>;
        })}</div><div className="queue-width"><b>{r.type==="Copias"?"Ancho":"Ancho actual"}:</b> {r.type==="Copias"?(r.details?.width||"—"):(r.details?.width_actual||"—")}{r.type==="Modificación"&&<> <b> · Ancho nuevo:</b> {r.details?.width_nuevo||"—"}</>}</div>
        {status==="pendiente_atencion" && r.type==="Modificación" && <div className="paper-total"><span>Total estimado de papel de esta solicitud</span><strong>{(r.details?.marked_items||[]).reduce((sum,x,i)=>sum+(Number(paperLengths[r.id]?.[i] ?? x.print_length_m)||0)*(Number(x.copies)||0),0).toFixed(2)} m</strong></div>}
        </>}
      </div>
      {allowed && <div className="queue-actions">{(status!=="pendiente_aprobacion" || canDecide(r)) && <><input className="compact-input" placeholder={status==="pendiente_aprobacion"?"Comentario (opcional)":"Nota de atención"} value={comment[r.id]||""} onChange={e=>setComment(v=>({...v,[r.id]:e.target.value}))}/>{status==="pendiente_aprobacion"?<><button className="primary small-btn" onClick={()=>onUpdate(r.id,{status:"pendiente_atencion",decision_by_name:userName,decision_by:role,decision_comment:comment[r.id]||""},{type:"aprobada",actor:userName,comment:comment[r.id]||""})}>Aprobar</button><button className="danger small-btn" onClick={()=>onUpdate(r.id,{status:"rechazada",decision_by_name:userName,decision_by:role,decision_comment:comment[r.id]||""},{type:"rechazada",actor:userName,comment:comment[r.id]||""})}>Rechazar</button></>:<button className="primary small-btn" onClick={()=>{
          if(r.type==="Modificación" && (r.details?.marked_items||[]).some((x,i)=>!String(paperLengths[r.id]?.[i] ?? x.print_length_m ?? "").trim() || Number(paperLengths[r.id]?.[i] ?? x.print_length_m)<=0)){
            window.alert("Registra un largo mayor que cero para cada marcada antes de finalizar la atención.");
            return;
          }
          const marked=(r.details?.marked_items||[]).map((x,i)=>({...x,
            print_length_m:r.type==="Modificación"?(Number(paperLengths[r.id]?.[i] ?? x.print_length_m)||0):x.print_length_m,
            paper_meters:r.type==="Modificación"?(Number(paperLengths[r.id]?.[i] ?? x.print_length_m)||0)*(Number(x.copies)||0):x.paper_meters
          }));
          const totalPaper=r.type==="Modificación"?marked.reduce((sum,x)=>sum+(Number(x.paper_meters)||0),0):undefined;
          onUpdate(r.id,{status:"atendida",attended_at:new Date().toISOString(),attended_by:userName||role,attention_note:comment[r.id]||"",
            ...(r.type==="Modificación"?{details:{...r.details,marked_items:marked},total_paper_meters:totalPaper}:{})},
            {type:"atendida",actor:userName||role,comment:comment[r.id]||"",...(r.type==="Modificación"?{total_paper_meters:totalPaper}:{})});
        }}>Marcar atendida</button>}</>}</div>}
      {status==="pendiente_aprobacion" && allowed && !canDecide(r) && <small className="muted">Consulta: esta solicitud corresponde a un proceso que no puedes aprobar.</small>}
      {status==="pendiente_atencion"&&r.decision_by_name&&<small className="muted">Aprobó: {r.decision_by_name}</small>}
    </article>):<div className="panel table-empty">No hay solicitudes en esta bandeja.</div>}</div></>;
}
function IndicatorsPage({rows=[]}) {
  const [period,setPeriod]=useState("month");
  const [weekValue,setWeekValue]=useState(()=>{const d=new Date();const t=new Date(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate()));const day=t.getUTCDay()||7;t.setUTCDate(t.getUTCDate()+4-day);const yearStart=new Date(Date.UTC(t.getUTCFullYear(),0,1));const week=Math.ceil((((t-yearStart)/86400000)+1)/7);return `${t.getUTCFullYear()}-W${String(week).padStart(2,"0")}`;});
  const [monthValue,setMonthValue]=useState(()=>new Date().toISOString().slice(0,7));
  const [yearValue,setYearValue]=useState(()=>String(new Date().getFullYear()));
  const bounds=()=>{
    if(period==="week") { const [y,w]=weekValue.split("-W").map(Number);const jan4=new Date(y,0,4);const monday=new Date(jan4);monday.setDate(jan4.getDate()-((jan4.getDay()+6)%7)+(w-1)*7);const end=new Date(monday);end.setDate(monday.getDate()+7);return [monday,end]; }
    if(period==="month") {const [y,m]=monthValue.split("-").map(Number);return [new Date(y,m-1,1),new Date(y,m,1)];}
    if(period==="year") {const y=Number(yearValue);return [new Date(y,0,1),new Date(y+1,0,1)];}
    return [null,null];
  };
  const [from,to]=bounds();
  const filtered=rows.filter(r=>{const d=new Date(r.attended_at||r.updated_at||r.created_at);return !Number.isNaN(d.getTime())&&(!from||d>=from)&&(!to||d<to);});
  const attended=filtered.filter(r=>r.status==="atendida");
  const countBy=(list,fn)=>Object.entries(list.reduce((a,x)=>{const k=fn(x)||"No registrado";a[k]=(a[k]||0)+1;return a;},{})).sort((a,b)=>b[1]-a[1]);
  const types=["Copias","Modificación","Piezas o Cambios","Plantillas"];
  const processCounts=types.map(type=>({type,count:attended.filter(r=>r.type===type).length}));
  const totalAttended=attended.length;
  const daysWithActivity=new Set(attended.map(r=>(r.attended_at||r.updated_at||r.created_at||"").slice(0,10)).filter(Boolean)).size;
  const avg=(n)=>daysWithActivity?(n/daysWithActivity).toFixed(1):"0.0";
  const references=totalAttended;
  const topTalleres=countBy(attended.filter(r=>r.type==="Piezas o Cambios" || r.type==="Plantillas"),r=>r.details?.workshop);
  const templateRequests=attended.filter(r=>r.type==="Plantillas");
  const templateTypes=countBy(templateRequests.flatMap(r=>(r.details?.templates||[]).map(t=>t.template_type)),x=>x);
  const templateWorkshops=countBy(templateRequests,r=>r.details?.workshop);
  const topAreas=countBy(attended,r=>r.details?.requester_area||r.requester_area||r.requester?.area||"No registrada");
  const topSolicitantes=(type)=>countBy(attended.filter(r=>r.type===type),r=>r.requester_name||r.requester?.full_name||r.requester?.email);
  const tracers=countBy(attended,r=>r.attended_by);
  const paperRequests=attended.filter(r=>r.type==="Modificación");
  const totalPaperMeters=paperRequests.reduce((sum,r)=>sum+(Number(r.total_paper_meters)||0),0);
  const chartBuckets=(()=>{
    const make=(label,key)=>({label,key,value:0});
    if(period==="week"){
      const [y,w]=weekValue.split("-W").map(Number);const jan4=new Date(y,0,4);const monday=new Date(jan4);monday.setDate(jan4.getDate()-((jan4.getDay()+6)%7)+(w-1)*7);
      return Array.from({length:7},(_,i)=>{const d=new Date(monday);d.setDate(monday.getDate()+i);return make(["Dom","Lun","Mar","Mié","Jue","Vie","Sáb"][d.getDay()],d.toISOString().slice(0,10));});
    }
    if(period==="month"){
      const [y,m]=monthValue.split("-").map(Number);
      return Array.from({length:4},(_,i)=>make(`Semana ${i+1}`,`${y}-${String(m).padStart(2,"0")}-W${i+1}`));
    }
    const y=period==="year"?Number(yearValue):new Date().getFullYear();
    if(period==="year") return Array.from({length:12},(_,i)=>make(["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"][i],`${y}-${String(i+1).padStart(2,"0")}`));
    const months=[...new Set(paperRequests.map(r=>(r.attended_at||r.updated_at||r.created_at||"").slice(0,7)).filter(Boolean))].sort();
    return months.map(key=>make(key,key));
  })();
  paperRequests.forEach(r=>{
    const date=new Date(r.attended_at||r.updated_at||r.created_at);
    if(Number.isNaN(date.getTime())) return;
    let key="";
    if(period==="week") key=date.toISOString().slice(0,10);
    else if(period==="month") key=`${monthValue}-W${Math.min(4,Math.floor((date.getDate()-1)/7)+1)}`;
    else key=date.toISOString().slice(0,7);
    const bucket=chartBuckets.find(x=>x.key===key);
    if(bucket) bucket.value+=Number(r.total_paper_meters)||0;
  });
  const maxPaper=Math.max(1,...chartBuckets.map(x=>x.value));
  const chartTitle=period==="week"?"Consumo por día (7 días)":period==="month"?"Consumo por semana (4 semanas)":period==="year"?"Consumo por mes (12 meses)":"Consumo mensual (histórico)";
  const MetricList=({items,total})=><div className="metric-list">{items.length?items.map(([name,n])=><div className="metric-row" key={name}><div className="metric-label"><b>{name}</b><span>{n} ({total?Math.round(n/total*100):0}%)</span></div><div className="metric-track"><i style={{width:`${total?n/total*100:0}%`}}/></div></div>):<p className="muted">Aún no hay datos registrados en este período.</p>}</div>;
  return <><PageTitle eyebrow="ANÁLISIS DE GESTIÓN" title="Indicadores por módulo" description="Consulta primero el resumen general y después los resultados organizados por proceso."/>
    <section className="panel indicator-filters"><div><b>Período de análisis</b><p className="muted">Los indicadores se recalculan según el período seleccionado.</p></div><div className="filter-controls"><select value={period} onChange={e=>setPeriod(e.target.value)}><option value="week">Por semana</option><option value="month">Por mes</option><option value="year">Por año</option><option value="all">Todo el historial</option></select>{period==="week"&&<input aria-label="Semana" type="week" value={weekValue} onChange={e=>setWeekValue(e.target.value)}/ >}{period==="month"&&<input aria-label="Mes" type="month" value={monthValue} onChange={e=>setMonthValue(e.target.value)}/ >}{period==="year"&&<input aria-label="Año" type="number" min="2020" max="2100" value={yearValue} onChange={e=>setYearValue(e.target.value)}/ >}</div></section>
    <nav className="indicator-process-nav" aria-label="Navegar indicadores">
      <a href="#indicadores-general">General</a><a href="#indicadores-papel">Gasto de papel</a><a href="#indicadores-copias">Copias</a><a href="#indicadores-modificacion">Modificación</a><a href="#indicadores-piezas">Piezas o Cambios</a><a href="#indicadores-plantillas">Plantillas</a><a href="#indicadores-gestion">Gestión general</a>
    </nav>
    <section className="indicator-section" id="indicadores-general"><h2>Resumen general</h2><p className="muted">Volumen de atención y participación de cada proceso en el período seleccionado.</p>
      <div className="stats-grid"><Stat label="Solicitudes / referencias atendidas" value={totalAttended} icon={CheckCircle2}/><Stat label="Promedio de solicitudes por día" value={avg(totalAttended)} icon={Activity}/><Stat label="Procesos con atención" value={processCounts.filter(x=>x.count>0).length} icon={ClipboardList}/></div>
      <h3>Participación por proceso</h3><div className="process-indicator-grid">{processCounts.map(x=><div className="process-indicator" key={x.type}><ProcessTag type={x.type}/><strong>{x.count}</strong><span>{totalAttended?((x.count/totalAttended)*100).toFixed(1):"0.0"}% del total</span><small>Promedio diario: {avg(x.count)}</small></div>)}</div>
    </section>
    <section className="indicator-section" id="indicadores-papel"><h2>Gasto de papel · Modificación</h2><p className="muted">Consumo registrado en solicitudes de Modificación atendidas. Este indicador se presenta al inicio por su importancia operativa.</p><div className="process-indicator-grid">
      <div className="process-indicator"><strong>{totalPaperMeters.toFixed(2)} m</strong><span>Consumo total en el período</span></div>
      <div className="process-indicator"><strong>{(totalPaperMeters/(daysWithActivity||1)).toFixed(2)} m</strong><span>Promedio diario de consumo</span></div>
    </div>
    <div className="panel paper-chart-panel"><div className="panel-head"><div><h3>Comportamiento del gasto de papel</h3><p className="muted">{chartTitle}</p></div><strong>{totalPaperMeters.toFixed(2)} m</strong></div>
      <div className={`paper-chart ${period==="year"||period==="all"?"paper-chart-months":""}`}>
        {chartBuckets.length?chartBuckets.map(b=><div className="paper-chart-column" key={b.key}><div className="paper-chart-value">{b.value.toFixed(1)} m</div><div className="paper-chart-track"><div className="paper-chart-bar" style={{height:`${Math.max(b.value?3:0,(b.value/maxPaper)*100)}%`}}/></div><span>{b.label}</span></div>):<p className="muted">No hay consumo de papel registrado en el período.</p>}
      </div>
    </div></section>
    <section className="indicator-section" id="indicadores-copias"><h2>Proceso · Copias</h2><p className="muted">Solicitudes atendidas y personas que más solicitan este proceso.</p><div className="process-indicator-grid"><div className="process-indicator"><strong>{processCounts.find(x=>x.type==="Copias").count}</strong><span>Solicitudes atendidas</span><small>Promedio diario: {avg(processCounts.find(x=>x.type==="Copias").count)}</small></div><div className="process-indicator"><strong>{topSolicitantes("Copias")[0]?.[1]||0}</strong><span>Solicitudes del solicitante más frecuente</span><small>{topSolicitantes("Copias")[0]?.[0]||"Sin registros"}</small></div></div><h3>Solicitantes frecuentes</h3><div className="panel"><MetricList items={topSolicitantes("Copias")} total={processCounts.find(x=>x.type==="Copias").count}/></div></section>
    <section className="indicator-section" id="indicadores-modificacion"><h2>Proceso · Modificación</h2><p className="muted">Solicitudes atendidas y solicitantes frecuentes. El consumo de papel se presenta al inicio del tablero.</p><div className="process-indicator-grid"><div className="process-indicator"><strong>{processCounts.find(x=>x.type==="Modificación").count}</strong><span>Solicitudes atendidas</span><small>Promedio diario: {avg(processCounts.find(x=>x.type==="Modificación").count)}</small></div></div><h3>Solicitantes frecuentes</h3><div className="panel"><MetricList items={topSolicitantes("Modificación")} total={processCounts.find(x=>x.type==="Modificación").count}/></div></section>
    <section className="indicator-section" id="indicadores-piezas"><h2>Proceso · Piezas o Cambios</h2><p className="muted">Volumen de solicitudes y talleres o entidades más frecuentes.</p><div className="process-indicator-grid"><div className="process-indicator"><strong>{processCounts.find(x=>x.type==="Piezas o Cambios").count}</strong><span>Solicitudes atendidas</span><small>Promedio diario: {avg(processCounts.find(x=>x.type==="Piezas o Cambios").count)}</small></div></div><h3>Talleres más solicitados</h3><div className="panel"><MetricList items={countBy(attended.filter(r=>r.type==="Piezas o Cambios"),r=>r.details?.workshop)} total={processCounts.find(x=>x.type==="Piezas o Cambios").count}/></div></section>
    <section className="indicator-section" id="indicadores-plantillas"><h2>Proceso · Plantillas</h2><p className="muted">Solicitudes atendidas, tipos de plantilla y talleres o entidad asociados.</p><div className="process-indicator-grid"><div className="process-indicator"><strong>{templateRequests.length}</strong><span>Solicitudes atendidas</span><small>{totalAttended?((templateRequests.length/totalAttended)*100).toFixed(1):"0.0"}% del total</small></div><div className="process-indicator"><strong>{templateRequests.reduce((n,r)=>n+(r.details?.templates||[]).length,0)}</strong><span>Plantillas solicitadas</span></div></div><div className="indicator-columns"><section><h3>Tipos de plantilla más solicitados</h3><div className="panel"><MetricList items={templateTypes} total={templateTypes.reduce((n,x)=>n+x[1],0)}/></div></section><section><h3>Talleres / entidad</h3><div className="panel"><MetricList items={templateWorkshops} total={templateRequests.length}/></div></section></div></section>
    <section className="indicator-section" id="indicadores-gestion"><h2>Indicadores generales de gestión</h2><div className="indicator-columns"><section><h3>Áreas más frecuentes</h3><p className="muted">Áreas de los solicitantes con mayor cantidad de solicitudes atendidas.</p><div className="panel"><MetricList items={topAreas} total={attended.length}/></div></section><section><h3>Atención por trazador</h3><p className="muted">Solicitudes atendidas por persona, con distribución por proceso.</p><div className="tracer-indicator-grid">{tracers.length?tracers.map(([name,total])=>{const own=attended.filter(r=>(r.attended_by||"No registrado")===name);return <article className="panel tracer-indicator" key={name}><div className="tracer-indicator-head"><b>{name}</b><strong>{total}</strong></div><span className="muted">{totalAttended?((total/totalAttended)*100).toFixed(1):"0.0"}% de la atención · Promedio diario {avg(total)}</span><div className="tracer-process-list">{types.map(type=><div key={type}><span>{type}</span><b>{own.filter(r=>r.type===type).length}</b></div>)}</div></article>;}):<div className="panel table-empty">Aún no hay solicitudes atendidas en este período.</div>}</div></section></div></section>
    <p className="indicator-footnote">El promedio diario divide las solicitudes atendidas entre los días del período en los que hubo al menos una atención. Los indicadores cuentan solicitudes atendidas como referencias atendidas (una por solicitud).</p>
  </>;
}
function Status({value}) { const names={pendiente_aprobacion:"Pendiente de aprobación",aprobada:"Aprobada",rechazada:"Rechazada",pendiente_atencion:"Pendiente de atención",en_proceso:"En proceso",atendida:"Atendida"}; return <span className={`status ${value}`}>{names[value]||value}</span>; }
function OperationalPage({rows=[]}) {
  const pending = rows.filter(r => ["pendiente_aprobacion","pendiente_atencion","en_proceso"].includes(r.status));
  const recent = rows.slice(0,12);
  return <><PageTitle eyebrow="CONTROL RESTRINGIDO" title="Control operativo" description="Referencias pendientes y actividad reciente. Visible solo para Administrador y Trazador."/>
    <div className="stats-grid"><Stat label="Referencias pendientes" value={pending.length} icon={ClipboardList}/><Stat label="Solicitudes en actividad" value={recent.length} icon={Activity}/></div>
    <section className="panel"><div className="panel-head"><div><h2>Referencias pendientes</h2><p className="muted">Solicitudes que aún no han sido atendidas.</p></div></div><div className="table-wrap"><table><thead><tr><th>Solicitud</th><th>Proceso</th><th>OP</th><th>Referencia</th><th>Estado</th></tr></thead><tbody>{pending.length?pending.map(r=><tr key={r.id}><td>#{r.request_number}</td><td><ProcessTag type={r.type}/></td><td>{r.op||"—"}</td><td>{r.reference||"Pendiente"}</td><td><Status value={r.status}/></td></tr>):<tr><td colSpan="5" className="table-empty">No hay referencias pendientes.</td></tr>}</tbody></table></div></section>
    <section className="panel" style={{marginTop:18}}><div className="panel-head"><div><h2>Actividad reciente</h2><p className="muted">Últimas solicitudes registradas en este navegador.</p></div><Activity/></div><div className="table-wrap"><table><thead><tr><th>Solicitud</th><th>Proceso</th><th>Solicitante</th><th>Estado</th><th>Fecha</th></tr></thead><tbody>{recent.length?recent.map(r=><tr key={r.id}><td>#{r.request_number}</td><td><ProcessTag type={r.type}/></td><td>{r.requester_name||"—"}</td><td><Status value={r.status}/></td><td>{new Date(r.created_at).toLocaleDateString("es-CO")}</td></tr>):<tr><td colSpan="5" className="table-empty">Sin actividad registrada.</td></tr>}</tbody></table></div></section>
  </>;
}


function DataPage() {
  const [workshops,setWorkshops]=useState(readWorkshops);
  const [name,setName]=useState(""); const [message,setMessage]=useState(""); const [error,setError]=useState("");
  const [opFile,setOpFile]=useState(null); const [opPreview,setOpPreview]=useState([]); const [opImportError,setOpImportError]=useState(""); const [opImportMessage,setOpImportMessage]=useState("");
  const [currentOps,setCurrentOps]=useState(productionOrders);
  useEffect(()=>{let active=true;readProductionOrders().then(rows=>{if(active)setCurrentOps(rows);});return()=>{active=false;};},[]);
  const [fileName,setFileName]=useState("");
  function addWorkshop(e){e.preventDefault();setError("");setMessage("");const clean=name.trim().replace(/\\s+/g," ");if(!clean){setError("Escribe el nombre del taller.");return;}if(workshops.some(x=>x.toLocaleLowerCase("es")===clean.toLocaleLowerCase("es"))){setError("Ese taller ya está registrado.");return;}const next=[...workshops,clean].sort((a,b)=>a.localeCompare(b,"es"));setWorkshops(next);localStorage.setItem(WORKSHOPS_KEY,JSON.stringify(next));setName("");setMessage("Taller agregado al catálogo.");}
  const normalizeHeader=value=>String(value??"").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]/g,"");
  async function readOpExcel(file){
    setOpImportError("");setOpImportMessage("");setOpPreview([]);setOpFile(file);setFileName(file?.name||"");
    if(!file)return;
    try{
      const buffer=await file.arrayBuffer();
      const workbook=XLSX.read(buffer,{type:"array"});
      const sheet=workbook.Sheets[workbook.SheetNames[0]];
      if(!sheet)throw new Error("El archivo no contiene hojas de cálculo.");
      const range=XLSX.utils.decode_range(sheet["!ref"]||"A1");
      const cellText=(r,c)=>{
        const cell=sheet[XLSX.utils.encode_cell({r,c})];
        if(!cell)return "";
        return String(cell.w??cell.v??"").trim();
      };
      // CICLO INTERNO: encabezados fijos en A6 (OP) y B6 (Referencia).
      const headerOp=normalizeHeader(cellText(5,0).replace(/[\uFEFF\u200B]/g,""));
      const headerReference=normalizeHeader(cellText(5,1).replace(/[\uFEFF\u200B]/g,""));
      if(headerOp!=="op" || headerReference!=="referencia"){
        throw new Error(`No se reconocieron los encabezados. SIGET leyó A6="${cellText(5,0)}" y B6="${cellText(5,1)}". Se esperaba OP en A6 y Referencia en B6.`);
      }
      const parsed=[];
      for(let r=6;r<=range.e.r;r++){
        const opValue=cellText(r,0).toUpperCase();
        const refValue=cellText(r,1).toUpperCase();
        if(opValue&&refValue)parsed.push({op:opValue,reference:refValue});
      }
      const unique=new Map(); parsed.forEach(x=>unique.set(x.op,x));
      const result=[...unique.values()];
      if(!result.length)throw new Error("No hay registros con OP y referencia válidas.");
      setOpPreview(result);
    }catch(err){setOpImportError(err.message||"No fue posible leer el Excel.");}
  }
  function confirmOpImport(){
    setOpImportError("");setOpImportMessage("");
    if(!opPreview.length)return;
    const merged=new Map(currentOps.map(x=>[String(x.op).trim().toUpperCase(),{op:String(x.op).trim().toUpperCase(),reference:String(x.reference||"").trim().toUpperCase()}]));
    let added=0,updated=0;
    opPreview.forEach(item=>{
      const prior=merged.get(item.op);
      if(!prior){merged.set(item.op,item);added++;}
      else if(prior.reference!==item.reference){merged.set(item.op,item);updated++;}
    });
    const next=[...merged.values()].sort((a,b)=>a.op.localeCompare(b.op,"es",{numeric:true}));
    saveProductionOrders(next).then(()=>{
      setCurrentOps(next);setOpPreview([]);setOpFile(null);setFileName("");
      setOpImportMessage(`Catálogo actualizado: ${added} OP nuevas agregadas y ${updated} referencias actualizadas. Se conservaron las OP anteriores aunque ya no aparezcan en el Excel.`);
    }).catch(()=>setOpImportError("No fue posible guardar el catálogo en el navegador. Intenta nuevamente o usa otro navegador."));
  }
  return <><PageTitle eyebrow="ADMINISTRACIÓN" title="Datos del sistema" description="Actualiza OP y referencias, y administra el catálogo de talleres."/>
    <section className="panel" style={{marginTop:18,padding:22}}>
      <div className="panel-head"><div><h2>Actualizar catálogo de OP y referencias</h2><p className="muted">Carga el Excel que consulta el buscador de OP. La importación es acumulativa: conserva las OP históricas aunque desaparezcan del Excel por anulaciones.</p></div><FileText/></div>
      <div className="field"><label>Archivo Excel actualizado</label><input type="file" accept=".xlsx,.xls,.xlsm,.csv" onChange={e=>readOpExcel(e.target.files?.[0])}/><small className="muted">Compatible con el archivo CICLO INTERNO (.xlsm). Se leen las columnas A (OP) y B (Referencia), con encabezados en la fila 6 y registros desde la fila 7.</small></div>
      {fileName&&<p className="muted">Archivo seleccionado: <b>{fileName}</b></p>}
      {opImportError&&<p className="error-box">{opImportError}</p>}
      {opImportMessage&&<p className="success">{opImportMessage}</p>}
      {opPreview.length>0&&<><div className="stats-grid"><Stat label="Filas válidas detectadas" value={opPreview.length} icon={CheckCircle2}/><Stat label="OP históricas actuales" value={currentOps.length} icon={Archive}/></div><div className="table-wrap" style={{maxHeight:260,overflow:"auto",marginTop:12}}><table><thead><tr><th>OP</th><th>Referencia</th></tr></thead><tbody>{opPreview.slice(0,100).map(item=><tr key={item.op}><td>{item.op}</td><td>{item.reference}</td></tr>)}</tbody></table></div><small className="muted">Vista previa de hasta 100 registros. Al confirmar, se incorporarán todas las filas válidas.</small><div style={{display:"flex",gap:10,marginTop:16}}><button type="button" className="primary" onClick={confirmOpImport}>Confirmar actualización acumulativa</button><button type="button" className="secondary" onClick={()=>{setOpPreview([]);setOpFile(null);setFileName("");}}>Cancelar</button></div></>}
      <p className="muted" style={{marginTop:14}}>Catálogo disponible en este navegador: <b>{currentOps.length.toLocaleString("es-CO")} OP</b>. Para compartir las actualizaciones con todos los usuarios, posteriormente conectaremos este catálogo a Supabase.</p>
    </section>

    <div className="users-layout">
      <form className="panel user-create" onSubmit={addWorkshop}><div className="panel-head"><div><h2>Agregar taller</h2><p className="muted">El nuevo nombre quedará disponible en todos los campos de taller.</p></div><Archive/></div><div className="field"><label>Nombre del taller o entidad</label><input value={name} onChange={e=>setName(e.target.value)} placeholder="Nombre del taller" required/></div>{error&&<p className="error-box">{error}</p>}{message&&<p className="success">{message}</p>}<button className="primary">Agregar al catálogo</button></form>
      <section className="panel user-list"><div className="panel-head"><div><h2>Catálogo de talleres</h2><p className="muted">Incluye talleres externos y STF GROUP S.A. para solicitudes internas.</p></div><span className="role-chip">{workshops.length} registros</span></div><div className="table-wrap" style={{maxHeight:300,overflowY:"auto"}}><table><thead><tr><th>Nombre</th><th>Uso</th></tr></thead><tbody>{workshops.map(item=><tr key={item}><td><b>{item}</b></td><td>{item==="STF GROUP S.A."?"Solicitudes internas":"Taller / proveedor"}</td></tr>)}</tbody></table></div></section>
    </div>
    <div className="notice">Los catálogos modificados en esta versión se guardan en el navegador actual. La sincronización entre usuarios y equipos se habilitará al conectar los catálogos con Supabase.</div>
  </>;
}

function UsersPage({role,users:demoUsers=[],onUsersChange}) {
  const [name,setName]=useState("");
  const [email,setEmail]=useState("");
  const [password,setPassword]=useState("");
  const [userRole,setUserRole]=useState("Solicitante Corte");
  const [area,setArea]=useState("");
  const [workshopName,setWorkshopName]=useState("");
  const [users,setUsers]=useState(demoUsers);
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const areas=["Corte","Escalado y Trazo","Calidad","Patronaje Studio F","Patronaje Ela","Taller"];
  const serverMode=configured;

  async function refreshUsers() {
    if (!serverMode) return;
    const result=await adminUsers("list");
    setUsers((result.users||[]).map(u=>({...u,name:u.full_name})));
  }

  useEffect(()=>{
    if(serverMode) {
      setBusy(true);
      refreshUsers().catch(e=>setError(e.message)).finally(()=>setBusy(false));
    } else {
      setUsers(demoUsers);
    }
  },[serverMode]);

  async function createUser(e){
    e.preventDefault();
    setMessage("");
    setError("");
    const normalized=email.trim().toLowerCase();
    if(password.length<8){setError("La contraseña debe tener al menos 8 caracteres.");return;}
    if(area==="Taller"&&(!workshopName||userRole!=="Taller")){setError("Selecciona el rol Taller y el nombre del taller.");return;}
    if(area!=="Taller"&&!normalized.endsWith("@studiof.com.co")){setError("El personal interno debe utilizar el correo @studiof.com.co.");return;}
    setBusy(true);
    try {
      if(serverMode) {
        await adminUsers("create",{
          full_name:name.trim(),
          email:normalized,
          password,
          role:userRole,
          area,
          workshop_name:area==="Taller"?workshopName:""
        });
        await refreshUsers();
      } else {
        if([DEMO_ADMIN,...demoUsers].some(u=>u.email.toLowerCase()===normalized)){throw new Error("Ya existe una cuenta con ese correo.");}
        const next=[...demoUsers,{id:crypto.randomUUID(),name:name.trim(),email:normalized,password,role:userRole,area,workshop_name:area==="Taller"?workshopName:"",active:true,created_at:new Date().toISOString()}];
        onUsersChange(next);
        setUsers(next);
      }
      setName("");setEmail("");setPassword("");setUserRole("Solicitante Corte");setArea("");setWorkshopName("");
      setMessage("Usuario creado correctamente. Ya puede ingresar con su correo y contraseña.");
    } catch(e) {
      setError(e.message||"No fue posible crear el usuario.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleUser(user) {
    setError("");setMessage("");setBusy(true);
    try {
      if(serverMode) {
        await adminUsers("set_active",{user_id:user.id,active:user.active===false});
        await refreshUsers();
      } else {
        const next=demoUsers.map(u=>u.id===user.id?{...u,active:u.active===false}:u);
        onUsersChange(next);setUsers(next);
      }
      setMessage(user.active===false?"Usuario activado.":"Usuario desactivado.");
    } catch(e) {
      setError(e.message||"No fue posible cambiar el estado del usuario.");
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword(user) {
    const nextPassword=window.prompt(`Nueva contraseña para ${user.email} (mínimo 8 caracteres):`);
    if(nextPassword===null) return;
    if(nextPassword.length<8){setError("La contraseña debe tener al menos 8 caracteres.");return;}
    setError("");setMessage("");setBusy(true);
    try {
      await adminUsers("reset_password",{user_id:user.id,password:nextPassword});
      setMessage("Contraseña restablecida correctamente.");
    } catch(e) {
      setError(e.message||"No fue posible restablecer la contraseña.");
    } finally {
      setBusy(false);
    }
  }

  if(role!=="Administrador") return <><PageTitle eyebrow="ADMINISTRACIÓN" title="Usuarios y permisos" description="Gestiona las cuentas de acceso."/><div className="notice">No tienes permisos para administrar usuarios.</div></>;
  return <>
    <PageTitle eyebrow="ADMINISTRACIÓN" title="Usuarios y permisos" description="Crea cuentas reales, asigna roles, áreas y talleres."/>
    <div className="users-layout">
      <form className="panel user-create" onSubmit={createUser}>
        <div className="panel-head"><div><h2>Crear usuario</h2><p className="muted">El Administrador es el único autorizado para registrar cuentas.</p></div><Users/></div>
        <div className="field"><label>Nombre completo</label><input value={name} onChange={e=>setName(e.target.value)} placeholder="Nombre del usuario" required/></div>
        <div className="field"><label>Correo electrónico</label><input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="usuario@empresa.com" required/><small className="muted">Personal interno: @studiof.com.co. Talleres: cualquier dominio.</small></div>
        <div className="field"><label>Contraseña inicial</label><input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Mínimo 8 caracteres" minLength={8} required/><small className="muted">La contraseña se almacena de forma segura mediante Supabase Auth.</small></div>
        <div className="field"><label>Rol</label><select value={userRole} onChange={e=>setUserRole(e.target.value)}><option>Solicitante Corte</option><option>Solicitante Patronaje</option><option>Aprobador Corte</option><option>Trazador</option><option>Consulta</option><option>Auditor</option><option>Taller</option><option>Jefe de Escalado y Trazo</option><option>Administrador</option></select></div>
        <div className="field"><label>Área</label><select value={area} onChange={e=>{setArea(e.target.value);setWorkshopName("");}} required><option value="">Selecciona un área</option>{areas.map(item=><option key={item}>{item}</option>)}</select></div>
        {area==="Taller"&&<div className="field"><label>Nombre del Taller</label><WorkshopPicker value={workshopName} onChange={setWorkshopName} placeholder="Buscar nombre del taller..."/></div>}
        {error&&<p className="error-box">{error}</p>}
        {message&&<p className="success">{message}</p>}
        <button className="primary" disabled={busy}>{busy?"Procesando…":"Crear usuario"}</button>
      </form>
      <section className="panel user-list">
        <div className="panel-head"><div><h2>Usuarios registrados</h2><p className="muted">{serverMode?"Cuentas registradas en Supabase.":"Cuentas locales de demostración."}</p></div><span className="role-chip">{users.length} usuarios</span></div>
        {busy&&<p className="muted">Actualizando información…</p>}
        <div className="table-wrap"><table><thead><tr><th>Usuario</th><th>Correo</th><th>Rol</th><th>Área</th><th>Nombre del Taller</th><th>Estado</th><th>Acciones</th></tr></thead>
          <tbody>{users.length?users.map(u=><tr key={u.id}>
            <td><b>{u.name||u.full_name}</b></td><td>{u.email}</td><td>{u.role||"—"}</td><td>{u.area||"—"}</td><td>{u.workshop_name||"—"}</td>
            <td><span className={`status ${u.active===false?"rechazada":"atendida"}`}>{u.active===false?"Inactivo":"Activo"}</span></td>
            <td><div className="action-row"><button type="button" className="secondary" disabled={busy} onClick={()=>toggleUser(u)}>{u.active===false?"Activar":"Desactivar"}</button>{serverMode&&<button type="button" className="secondary" disabled={busy} onClick={()=>resetPassword(u)}>Restablecer clave</button>}</div></td>
          </tr>):<tr><td colSpan="7" className="table-empty">{busy?"Cargando usuarios…":"Todavía no hay usuarios registrados."}</td></tr>}</tbody>
        </table></div>
      </section>
    </div>
    {!serverMode&&<div className="notice"><ShieldCheck size={18}/> Estás en modo demostración local. Configura Supabase para administrar cuentas compartidas.</div>}
  </>;
}

export default App;
