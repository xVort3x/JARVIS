import React, { useMemo, useState } from 'react';
import {
  Activity, AlertTriangle, ArrowUpRight, BatteryCharging, Bell, Bluetooth, Check,
  ChevronDown, ChevronRight, Clock3, Cloud, Command, Copy, FileText, Folder,
  Home, Lock, Mic, MoreHorizontal, Pause, Play, Plus, Power, RefreshCw, Search,
  ShieldCheck, SlidersHorizontal, Sparkles, Sun, Volume2, Wifi, X, Zap
} from 'lucide-react';
import './jarvis-ui.css';

type Tone = 'blue' | 'green' | 'violet' | 'amber' | 'red' | 'muted';
type CardProps = { title?: string; eyebrow?: string; icon?: React.ReactNode; compact?: boolean; className?: string; children: React.ReactNode };
const cx = (...v: Array<string | false | undefined>) => v.filter(Boolean).join(' ');

export function GlassCard({ title, eyebrow, icon, compact, className, children }: CardProps) {
  return <section className={cx('j-card', compact && 'j-compact', className)}>
    {(title || eyebrow || icon) && <header className="j-card-head"><div className="j-heading">{icon && <span className="j-icon">{icon}</span>}<div>{eyebrow && <small>{eyebrow}</small>}{title && <h3>{title}</h3>}</div></div><button className="j-icon-btn" aria-label="More options" title="More options"><MoreHorizontal size={17}/></button></header>}
    {children}
  </section>;
}

export function StatusPill({ children, tone = 'green' }: { children: React.ReactNode; tone?: Tone }) {
  return <span className={`j-pill tone-${tone}`}><i />{children}</span>;
}
export function MetricTile({ label, value, detail, tone = 'blue' }: { label: string; value: string; detail?: string; tone?: Tone }) {
  return <div className="j-metric"><small>{label}</small><strong className={`text-${tone}`}>{value}</strong>{detail && <span>{detail}</span>}</div>;
}
export function MiniGauge({ value, label, tone = 'blue' }: { value: number; label: string; tone?: Tone }) {
  const v = Math.max(0, Math.min(100, value));
  return <div className={`j-gauge tone-${tone}`} style={{ '--value': `${v * 3.6}deg` } as React.CSSProperties}><div><b>{v}%</b><small>{label}</small></div></div>;
}

export function ConversationCard({ compact = false }: { compact?: boolean }) {
  const [thinking, setThinking] = useState(false); const [expanded, setExpanded] = useState(false);
  return <GlassCard title="Assistant conversation" eyebrow="RECENT ACTIVITY" icon={<Sparkles size={17}/>} compact={compact}>
    <div className="j-chat"><small className="j-chat-label">YOU · 2 MIN AGO</small><p>Summarise my schedule for today.</p><small className="j-chat-label assistant">J.A.R.V.I.S.</small><p className="j-answer">You have a live class this afternoon, followed by training. Your evening is reserved for study.</p>
      {expanded && <p className="j-subtle">I can also prepare reminders and estimate travel time before training.</p>}
    </div>
    <div className="j-inline-actions"><StatusPill tone={thinking ? 'violet' : 'green'}>{thinking ? 'Thinking' : 'Ready'}</StatusPill><span className="j-spacer"/><button className="j-icon-btn" title="Voice input" aria-label="Voice input"><Mic size={16}/></button><button className="j-icon-btn" title="Copy response" aria-label="Copy response" onClick={() => void navigator.clipboard?.writeText('You have a live class this afternoon, followed by training. Your evening is reserved for study.')}><Copy size={16}/></button><button className="j-icon-btn" title="Expand" aria-label="Expand conversation" onClick={() => setExpanded(!expanded)}><ArrowUpRight size={16}/></button><button className="j-button subtle" onClick={() => {setThinking(true); window.setTimeout(() => setThinking(false), 1200)}}>Ask again</button></div>
  </GlassCard>;
}

export function DailyBriefing() {
  return <GlassCard title="Good morning" eyebrow="MONDAY · 14 DECEMBER" icon={<Sparkles size={17}/> }>
    <p className="j-subtle">Here’s a quick look at what’s ahead.</p>
    <div className="j-brief-grid"><div><Cloud size={17}/><b>18°</b><small>Partly cloudy</small></div><div><Clock3 size={17}/><b>2 events</b><small>On your schedule</small></div><div><Zap size={17}/><b>Priority</b><small>Finish assignment</small></div></div>
    <div className="j-list-row"><span>• Live class at 2:15 PM</span><span>• Training at 5:30 PM</span><span>• Study session tonight</span></div>
    <button className="j-button primary full">Read briefing <ArrowUpRight size={15}/></button>
  </GlassCard>;
}

export function SmartHomeCard() {
  const [room, setRoom] = useState('Living room'); const [light, setLight] = useState(62); const [temp, setTemp] = useState(22); const [locked, setLocked] = useState(true);
  return <GlassCard title="Smart home" eyebrow="HOME CONTROL" icon={<Home size={17}/> }>
    <select className="j-select" value={room} onChange={e => setRoom(e.target.value)} aria-label="Select room"><option>Living room</option><option>Bedroom</option><option>Study</option></select>
    <div className="j-control-line"><span><Sun size={16}/> Lighting</span><b>{light}%</b></div><input aria-label="Lighting level" className="j-range" type="range" min="0" max="100" value={light} onChange={e => setLight(+e.target.value)}/>
    <div className="j-control-line"><span><Cloud size={16}/> Temperature</span><b>{temp}°C</b></div><input aria-label="Temperature" className="j-range violet" type="range" min="16" max="30" value={temp} onChange={e => setTemp(+e.target.value)}/>
    <button className="j-device-row" onClick={() => setLocked(!locked)}><span><Lock size={16}/> Front door</span><StatusPill tone={locked ? 'green' : 'amber'}>{locked ? 'Locked' : 'Unlocked'}</StatusPill></button>
    <div className="j-inline-actions"><StatusPill>3 devices online</StatusPill><StatusPill tone="muted">1 offline</StatusPill></div>
  </GlassCard>;
}

export function BatteryMonitor() {
  return <GlassCard title="Power" eyebrow="DEVICE STATUS" icon={<BatteryCharging size={17}/> }><div className="j-battery-layout"><MiniGauge value={84} label="Battery" tone="green"/><div><h2>84%</h2><StatusPill>Charging</StatusPill><p className="j-subtle">About 6h 20m remaining</p></div></div><Sparkline values={[8,12,10,18,13,24,17,28,22,31,26,38]}/></GlassCard>;
}

export function DeviceHealth() {
  const [running, setRunning] = useState(false);
  return <GlassCard title="Device health" eyebrow="SYSTEM" icon={<Activity size={17}/> }><div className="j-health-list"><HealthRow label="Storage" value="68%" pct={68}/><HealthRow label="Memory pressure" value="42%" pct={42}/><HealthRow label="Temperature" value="39°C" pct={39}/></div><div className="j-inline-actions"><StatusPill tone="green">System up to date</StatusPill><span className="j-spacer"/><button className="j-button" disabled={running} onClick={() => {setRunning(true);window.setTimeout(()=>setRunning(false),1500)}}>{running ? <><RefreshCw className="spin" size={14}/> Checking</> : 'Run diagnostics'}</button></div></GlassCard>;
}
function HealthRow({label,value,pct}:{label:string;value:string;pct:number}) { return <div className="j-health-row"><div><span>{label}</span><b>{value}</b></div><div className="j-track"><i style={{width:`${pct}%`}}/></div></div>; }

const files = [{name:'Project brief.docx',type:'DOC',date:'Today, 8:12 AM'},{name:'Training plan.pdf',type:'PDF',date:'Yesterday'},{name:'Voice notes.m4a',type:'AUDIO',date:'12 Dec'}];
export function FileSearchPanel() {
  const [query,setQuery]=useState(''); const [filter,setFilter]=useState('All');
  const shown=useMemo(()=>files.filter(f=>(filter==='All'||f.type===filter)&&f.name.toLowerCase().includes(query.toLowerCase())),[query,filter]);
  return <GlassCard title="File search" eyebrow="YOUR FILES" icon={<Folder size={17}/> }><div className="j-search"><Search size={16}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search files…" aria-label="Search files"/></div><div className="j-chips">{['All','DOC','PDF','AUDIO'].map(x=><button key={x} className={cx('j-chip',filter===x&&'selected')} onClick={()=>setFilter(x)}>{x}</button>)}</div>{shown.length?shown.map(f=><div className="j-file-row" key={f.name}><span className="j-file-icon"><FileText size={17}/></span><div><b>{f.name}</b><small>{f.date}</small></div><span className="j-file-type">{f.type}</span></div>):<div className="j-empty">No matching files found.</div>}</GlassCard>;
}

export function FocusTimer() {
  const [seconds,setSeconds]=useState(25*60); const [active,setActive]=useState(false);
  React.useEffect(()=>{if(!active)return;const id=window.setInterval(()=>setSeconds(s=>Math.max(0,s-1)),1000);return()=>window.clearInterval(id)},[active]);
  const mins=String(Math.floor(seconds/60)).padStart(2,'0'), secs=String(seconds%60).padStart(2,'0');
  return <GlassCard title="Focus session" eyebrow="DEEP WORK" icon={<Clock3 size={17}/> }><div className="j-timer"><div className="j-timer-ring" style={{'--progress':`${(seconds/1500)*360}deg`} as React.CSSProperties}><b>{mins}:{secs}</b><small>FOCUS TIME</small></div></div><p className="j-focus-objective">Current objective <b>Complete assignment</b></p><div className="j-inline-actions centered"><button className="j-button primary" onClick={()=>setActive(!active)}>{active?<Pause size={15}/>:<Play size={15}/>} {active?'Pause':'Start'}</button><button className="j-button" onClick={()=>{setActive(false);setSeconds(1500)}}><RefreshCw size={14}/> Reset</button><StatusPill tone="violet">Quiet mode</StatusPill></div></GlassCard>;
}

export function NavigationCard() {
  const [started,setStarted]=useState(false);
  return <GlassCard title="Navigation" eyebrow="TRAVEL" icon={<ArrowUpRight size={17}/> }><div className="j-route"><div className="j-route-map"><span className="route-dot start"/><span className="route-path"/><span className="route-dot end"/></div><div><b>Westlands, Nairobi</b><small>Destination · 8.4 km</small><h2>24 min</h2><StatusPill tone="green">Light traffic</StatusPill></div></div><button className="j-button primary full" onClick={()=>setStarted(!started)}>{started?'Navigation preview active':'Start navigation'} <ArrowUpRight size={15}/></button></GlassCard>;
}

export function FinanceSnapshot() {
  const [hidden,setHidden]=useState(true);
  return <GlassCard title="Finance snapshot" eyebrow="SAMPLE DATA ONLY" icon={<Activity size={17}/> }><div className="j-finance-top"><div><small>Available balance</small><h2>{hidden?'••••••':'KSh 84,250'}</h2></div><button className="j-icon-btn" onClick={()=>setHidden(!hidden)} aria-label="Toggle balance privacy"><Lock size={16}/></button></div><div className="j-inline-actions"><StatusPill tone="green">+4.2% today</StatusPill><span className="j-subtle">Sample figures</span></div><Sparkline values={[15,12,17,16,22,18,26,23,31,28,37,40]}/><div className="j-spending"><span>Food <b>KSh 2,400</b></span><span>Transport <b>KSh 1,200</b></span><span>Other <b>KSh 900</b></span></div></GlassCard>;
}

export function IntelligenceFeed() {
  const stories=[['TECHNOLOGY','New battery research points to longer device life','8 min ago'],['SCIENCE','Astronomers map a distant planetary system','24 min ago'],['WORLD','Regional technology summit opens this week','1 hr ago']];
  const [saved,setSaved]=useState<number[]>([]);
  return <GlassCard title="Intelligence feed" eyebrow="LATEST UPDATES" icon={<Sparkles size={17}/> }>{stories.map((s,i)=><article className="j-story" key={s[1]}><div><small>{s[0]} · {s[2]}</small><b>{s[1]}</b><span>Source placeholder</span></div><button className={cx('j-icon-btn',saved.includes(i)&&'is-active')} onClick={()=>setSaved(a=>a.includes(i)?a.filter(x=>x!==i):[...a,i])} aria-label="Save story"><Check size={15}/></button></article>)}</GlassCard>;
}

export function ScreenAudioControls() {
  const [brightness,setBrightness]=useState(72),[volume,setVolume]=useState(45),[muted,setMuted]=useState(false),[device,setDevice]=useState('Speakers');
  return <GlassCard title="Screen & audio" eyebrow="QUICK CONTROLS" icon={<SlidersHorizontal size={17}/> }><div className="j-control-line"><span><Sun size={16}/> Brightness</span><b>{brightness}%</b></div><input className="j-range" type="range" min="0" max="100" value={brightness} onChange={e=>setBrightness(+e.target.value)} aria-label="Brightness"/><div className="j-control-line"><span><Volume2 size={16}/> Volume</span><b>{muted?'Muted':`${volume}%`}</b></div><input className="j-range violet" type="range" min="0" max="100" value={volume} onChange={e=>setVolume(+e.target.value)} aria-label="Volume" disabled={muted}/><div className="j-inline-actions"><select className="j-select grow" value={device} onChange={e=>setDevice(e.target.value)} aria-label="Output device"><option>Speakers</option><option>Headphones</option><option>Bluetooth audio</option></select><button className={cx('j-button',muted&&'selected')} onClick={()=>setMuted(!muted)}>{muted?'Unmute':'Mute'}</button></div><div className="j-inline-actions"><StatusPill tone="green">Microphone available</StatusPill><StatusPill tone="muted">{device} connected</StatusPill></div></GlassCard>;
}

const commands=['Open calendar','Start focus session','Show recent files','Enable quiet mode'];
export function CommandPalette() {
  const [q,setQ]=useState(''); const [selected,setSelected]=useState(0); const [ran,setRan]=useState('');
  const matches=commands.filter(c=>c.toLowerCase().includes(q.toLowerCase()));
  const handleKeys=(e:React.KeyboardEvent<HTMLInputElement>)=>{if(e.key==='ArrowDown'){e.preventDefault();setSelected(i=>Math.min(i+1,Math.max(0,matches.length-1)))}else if(e.key==='ArrowUp'){e.preventDefault();setSelected(i=>Math.max(0,i-1))}else if(e.key==='Enter'&&matches[selected]){setRan(matches[selected])}else if(e.key==='Escape'){setQ('');setRan('')}};
  return <GlassCard title="Command palette" eyebrow="SYSTEM ACTIONS" icon={<Command size={17}/> }><div className="j-search"><Command size={16}/><input autoComplete="off" value={q} onKeyDown={handleKeys} onChange={e=>{setQ(e.target.value);setSelected(0)}} placeholder="Type a command…" aria-label="Search commands"/></div><div className="j-command-list">{matches.map((c,i)=><button key={c} className={cx('j-command',selected===i&&'selected')} onMouseEnter={()=>setSelected(i)} onClick={()=>setRan(c)}><span>{c}</span><kbd>↵</kbd></button>)}{!matches.length&&<div className="j-empty">No commands match your search.</div>}</div>{ran&&<StatusPill tone="green">Selected: {ran}</StatusPill>}<p className="j-subtle">Use ↑ ↓ to browse · Enter to select · Esc to close</p></GlassCard>;
}

export function NotificationCenter() {
  const [items,setItems]=useState([{id:1,title:'System update ready',desc:'A new update is available.',read:false,priority:'High'},{id:2,title:'Calendar reminder',desc:'Training begins later today.',read:false,priority:'Normal'},{id:3,title:'Device connected',desc:'Your headphones are connected.',read:true,priority:'Low'}]); const [filter,setFilter]=useState('All');
  const visible=items.filter(x=>filter==='All'||x.priority===filter);
  return <GlassCard title="Notifications" eyebrow="ACTIVITY CENTER" icon={<Bell size={17}/> }><div className="j-chips">{['All','High','Normal','Low'].map(x=><button className={cx('j-chip',filter===x&&'selected')} key={x} onClick={()=>setFilter(x)}>{x}</button>)}</div>{visible.map(n=><div className={cx('j-notice',!n.read&&'unread')} key={n.id}><div><b>{n.title}</b><small>{n.desc}</small><small>{n.priority} priority</small></div><button className="j-icon-btn" aria-label={`Dismiss ${n.title}`} onClick={()=>setItems(a=>a.filter(x=>x.id!==n.id))}><X size={15}/></button></div>)}{!visible.length&&<div className="j-empty">You're all caught up.</div>}<button className="j-button subtle full" onClick={()=>setItems(a=>a.map(x=>({...x,read:true})))}>Mark all as read</button></GlassCard>;
}

export function SecurityScan() {
  const [scan,setScan]=useState(false); const [done,setDone]=useState(false);
  const run=()=>{setScan(true);setDone(false);window.setTimeout(()=>{setScan(false);setDone(true)},2200)};
  return <GlassCard title="Security scan" eyebrow="PROTECTION" icon={<ShieldCheck size={17}/> }><div className="j-scan"><div className={cx('j-scan-ring',scan&&'scanning',done&&'complete')}><ShieldCheck size={27}/></div><div><b>{scan?'Scanning files…':done?'No threats detected':'Protection active'}</b><small>{scan?'Checking system files':done?'Scan completed just now':'Last scan · Today, 07:30'}</small><small>{scan?'1,284 files checked':'1,284 files checked'}</small></div></div><div className="j-inline-actions"><StatusPill tone={done?'green':scan?'violet':'green'}>{done?'Secure':scan?'In progress':'Protected'}</StatusPill><span className="j-spacer"/><button className="j-button" onClick={run} disabled={scan}>{scan?'Scanning':'Run scan'}</button><button className="j-icon-btn" onClick={()=>{setScan(false);setDone(false)}} aria-label="Cancel scan"><X size={15}/></button></div></GlassCard>;
}

export function MemoryPanel() {
  const [items,setItems]=useState(['Prefers a calm, minimal interface','Uses voice input frequently','Keeps widgets independently movable']); const [confirm,setConfirm]=useState(false);
  return <GlassCard title="Assistant memory" eyebrow="PERSONAL CONTEXT" icon={<Sparkles size={17}/> }><p className="j-subtle">Saved preferences help the assistant personalize responses. You control what is retained.</p>{items.map((x,i)=><div className="j-memory-row" key={x}><span>{x}</span><button className="j-icon-btn" aria-label={`Delete ${x}`} onClick={()=>setItems(a=>a.filter((_,j)=>j!==i))}><X size={15}/></button></div>)}<div className="j-inline-actions"><StatusPill tone="green">Permission: enabled</StatusPill><span className="j-spacer"/><button className="j-button" onClick={()=>setConfirm(true)}>Clear all</button></div>{confirm&&<div className="j-confirm"><b>Clear saved preferences?</b><p>This sample action removes the items shown in this panel.</p><button className="j-button" onClick={()=>setConfirm(false)}>Cancel</button><button className="j-button danger" onClick={()=>{setItems([]);setConfirm(false)}}>Confirm</button></div>}</GlassCard>;
}

export function CompactWidgets() {
  const [on,setOn]=useState(true); const [expanded,setExpanded]=useState(false);
  return <GlassCard title="Compact components" eyebrow="WIDGET LIBRARY" icon={<Zap size={17}/> }><div className="j-compact-grid"><StatusPill>Online</StatusPill><StatusPill tone="amber">Attention</StatusPill><MetricTile label="Latency" value="24 ms"/><MiniGauge value={76} label="Load"/><button className={cx('j-toggle',on&&'on')} onClick={()=>setOn(!on)} aria-label="Toggle connection"><i/></button><button className="j-icon-btn" title="Expand details" aria-label="Expand details" onClick={()=>setExpanded(!expanded)}><ChevronDown size={16}/></button></div>{expanded&&<div className="j-subtle">Connection stable · Last checked just now</div>}<div className="j-skeleton"><i/><i/><i/></div></GlassCard>;
}

function Sparkline({values}:{values:number[]}) { const points=values.map((v,i)=>`${i*100/(values.length-1)},${40-v}`).join(' ');return <svg className="j-sparkline" viewBox="0 0 100 42" preserveAspectRatio="none" aria-label="Recent trend"><polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.8" vectorEffect="non-scaling-stroke"/></svg>; }

export function JarvisModuleGallery() {
  return <main className="jarvis-gallery"><div className="j-gallery-intro"><div><small>J.A.R.V.I.S. · MODULAR INTERFACE KIT</small><h1>Independent intelligence.</h1><p>Move, resize and arrange each module to create your own workspace.</p></div><StatusPill tone="green">16 modules ready</StatusPill></div><div className="j-gallery-grid">
    <ConversationCard/><DailyBriefing/><SmartHomeCard/><BatteryMonitor/><DeviceHealth/><FileSearchPanel/><FocusTimer/><NavigationCard/><FinanceSnapshot/><IntelligenceFeed/><ScreenAudioControls/><CommandPalette/><NotificationCenter/><SecurityScan/><MemoryPanel/><CompactWidgets/>
  </div></main>;
}
