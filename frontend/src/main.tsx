import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowUpRight,
  ArrowRight,
  Bookmark,
  CalendarDays,
  Search as SearchIcon,
  Check,
  Compass,
  House,
  Info,
  MapPin,
  SlidersHorizontal,
  Sunrise,
  Map as CampusMap,
  Bus,
  Car,
  Utensils,
  List,
  Sparkles,
  BookOpen,
  Dumbbell,
  X,
} from "lucide-react";
import { Button } from "./components/ui/button";
import {
  formatET,
  initial,
  readSaved,
  recommend,
  storageKey,
  topics,
  todayET,

  type CampusEvent,
  type Filters,
} from "./api";
import "./style.css";

import {CampusMapView} from "./CampusMap";
import {SwipeDeck} from "./SwipeDeck";
import {Schedule} from "./Schedule";
import {Today, useHomeCommute} from "./Today";
import {Dining,Facilities,useDiningOccupancy} from "./Widgets";
import {readCourses,storeCourses,useCampus,places,core,type Tab,type Course} from "./companion";
import "./companion.css";
import "./discovery.css";
import "./interface.css";

import {downloadCalendar} from "./eventCalendar";
import {useFavoritePlaces} from "./userPlaces";
import {hasFreeFood} from "./eventPerks";
const tabs:Tab[]=["Today","Map","Events","Dining","Schedule","Saved","About"];
function todaySection() {
  return /^#today-(calendar|campus|commute)$/.test(location.hash) ? location.hash.slice(1) : "";
}
function currentTab():Tab{return tabs.find(t=>t.toLowerCase()===location.hash.slice(1))||(location.hash==="#campus"?"Events":"Today")}
function scrollToTodaySection() {
  const id=todaySection();
  if(id)document.getElementById(id)?.scrollIntoView({block:"start"});
}
const resources = [
  ["Campus map", "Buildings and walking directions", "https://maps.charlotte.edu/", CampusMap],
  ["Niner Transit", "Bus routes and tracking", "https://pats.charlotte.edu/transportation/on-campus-transportation/niner-transit-bus-service/", Bus],
  ["Parking", "Deck availability", "https://parkingavailability.charlotte.edu/", Car],
  ["Dining", "Dining hall and café hours", "https://dineoncampus.com/unccharlotte/hours-of-operation", Utensils],
  ["Atkins Library", "Library hours", "https://library.charlotte.edu/visit-study/hours", BookOpen],
  ["University Recreation", "Gym and pool hours", "https://urec.charlotte.edu/home/facilities-hours", Dumbbell],
] as const;
type Search =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ready"; model?:string; more:boolean; events: CampusEvent[]; mode:"model"|"calendar"; sources:Record<string,string> };

function EventRow({
  event,
  saved,
  toggle,
  show,
  calendar,
}: {
  event: CampusEvent;
  saved: boolean;
  toggle: () => void;
  show:()=>void;
  calendar?:()=>void;
}) {
  const url = event.url && /^https?:\/\//i.test(event.url) ? event.url : null;
  const freeFood=hasFreeFood(event.title,event.description);
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const image = event.image_url?.startsWith("https://") && event.image_url !== failedImage
    ? event.image_url : null;
  return (
    <li className={image ? "event with-image" : "event"}>
      {image ? (
        <img className="event-photo" src={image} alt="" width={128} height={96}
          loading="lazy" decoding="async" referrerPolicy="no-referrer"
          onError={() => setFailedImage(image)} />
      ) : (
      <time className="calendar" dateTime={event.start_at}>
        <small>{formatET(event.start_at, { month: "short" })}</small>
        <b>{formatET(event.start_at, { day: "numeric" })}</b>
      </time>)}
      <div className="event-body">
        <div className="event-time">
          {formatET(event.start_at, image ? { weekday:"short", month:"short", day:"numeric" } : { weekday: "short" })} ·{" "}
          {formatET(event.start_at, {
            hour: "numeric",
            minute: "2-digit",
            timeZoneName: "short",
          })}{" "}
          · {formatET(event.start_at, { year: "numeric" })}
        </div>
        <h3>
          <button className="event-detail" onClick={show}>{event.title}</button>
        </h3>
          {url&&<a className="source-link" href={url} target="_blank" rel="noreferrer" aria-label={"Official event page for "+event.title}><ArrowUpRight size={15}/> {event.source==="ninerengage"?"Niner Engage":event.source==="campusevents"?"Campus Events":"Official listing"}</a>}
        <div className="place">
          <MapPin size={14} />
          {event.location || "Location not listed"}
        </div>
        {calendar&&<button className="event-calendar-link" onClick={calendar}><CalendarDays size={15}/> Add to Calendar</button>}
        {freeFood&&<span className="free-food-tag">Free food</span>}
        {!!event.topics.length && (
          <div className="tags">
            {event.topics.map((t) => (
              <span key={t}>{t}</span>
            ))}
          </div>
        )}
      </div>
      <Button
        variant="ghost"
        className="save"
        aria-pressed={saved}
        aria-label={(saved ? "Unsave " : "Save ") + event.title}
        onClick={toggle}
      >
        <Bookmark fill={saved ? "currentColor" : "none"} size={20} />
      </Button>
    </li>
  );
}

function FiltersDialog({
  filters,
  apply,
  close, source, changeSource,
}: {
  source:string; changeSource:(name:string)=>void;
  filters: Filters;
  apply: (f: Filters) => void;
  close: () => void;
}) {
  const [draft, setDraft] = useState(filters);
  const [calendar,pickCalendar]=useState(source);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  function submit(e: FormEvent) {
    e.preventDefault();
    changeSource(calendar);apply(draft);
    close();
  }
  return (
    <dialog ref={ref} onCancel={close} aria-labelledby="filter-title">
      <form onSubmit={submit}>
        <div className="dialog-head">
          <h2 id="filter-title">Search preferences</h2>
          <Button
            type="button"
            variant="ghost"
            aria-label="Close preferences"
            onClick={close}
          >
            <X size={20} />
          </Button>
        </div>
        <label>
          Calendar<select value={calendar} onChange={e=>pickCalendar(e.target.value)}>{["All sources","Niner Engage","Campus Events"].map(name=><option key={name}>{name}</option>)}</select>
        </label>
        <label>
          What are you looking for? <span>Optional</span>
          <textarea
            rows={3}
            maxLength={1000}
            value={draft.free_text}
            placeholder="Coding workshops, live music…"
            onChange={(e) => setDraft({ ...draft, free_text: e.target.value })}
          />
        </label>
        <label>
          Start date <span>Optional · Eastern Time</span>
          <input
            type="date"
            min={todayET()}
            max="2099-12-31"
            value={draft.date}
            onChange={(e) => setDraft({ ...draft, date: e.target.value })}
          />
        </label>
        <label>
          End date <span>Optional</span>
          <input type="date" min={draft.date||todayET()} max="2099-12-31" value={draft.through} onChange={e=>setDraft({...draft,through:e.target.value})}/>
        </label>
        <label>
          Number of results
          <input
            type="number"
            min={1}
            max={50}
            step={1}
            required
            value={Number.isFinite(draft.limit) ? draft.limit : ""}
            onChange={(e) =>
              setDraft({ ...draft, limit: e.target.valueAsNumber })
            }
          />
        </label>
        <Button type="submit">
          Show events <ArrowRight size={17} />
        </Button>
      </form>
    </dialog>
  );
}

function App() {
  const [tab, switchTab] = useState<Tab>(currentTab);
  const mapReturn=useRef<Tab>("Today");
  function setTab(t:Tab){if(t==="Map"&&tab!=="Map")mapReturn.current=tab;switchTab(t);location.hash=t.toLowerCase();setNotice("");window.scrollTo({top:0})}
  useEffect(()=>{
    const sync=()=>{
      switchTab(currentTab());
      if(todaySection())scrollToTodaySection();
      else window.scrollTo({top:0});
    };
    window.addEventListener("hashchange",sync);
    return()=>window.removeEventListener("hashchange",sync);
  },[]);
  useEffect(()=>{if(tab==="Today")scrollToTodaySection()},[tab]);
  const [todayDate,setTodayDate]=useState(todayET);
  const [source,setSource]=useState("All sources");
  const [mapMode,setMapMode]=useState("Places"),[category,setCategory]=useState("All"),[place,choose]=useState("");
  const [stop,setStop]=useState("7514"),commute=useHomeCommute();
  const occupancy=useDiningOccupancy(tab==="Today"||tab==="Dining");
  const campus=useCampus(tab==="Today"&&commute.stop?commute.stop:stop);
  const [scheduleDay,setScheduleDay]=useState("");
  const [addingClass,setAddingClass]=useState(false);
  function showSchedule(date:string,add:boolean){setScheduleDay(date);setAddingClass(add);setTab("Schedule")}
  const [courses,setCourses]=useState(readCourses);
  const [detail,setDetail]=useState<CampusEvent|null>(null);
  const detailRef=useRef<HTMLDialogElement>(null);
  useEffect(()=>{if(detail)detailRef.current?.showModal()},[detail]);
  const [,tick]=useState(0);useEffect(()=>{const t=setInterval(()=>tick(x=>x+1),60000);return()=>clearInterval(t)},[]);
  function updateCourses(c:Course[]){setCourses(c);try{storeCourses(c)}catch{setNotice("Changes kept for this visit. Browser storage is unavailable.")}}
  function openMap(mode:string){setMapMode(["Transit","Parking"].includes(mode)?mode:"Places");setCategory(mode==="Transit"?"Bus stops":mode==="Parking"?"Parking":["Study spaces","Classrooms"].includes(mode)?mode:"All");choose("");setTab("Map")}
  function openPlace(id:string){setCategory("All");setMapMode("Places");choose(id);setTab("Map")}
  function findEvents(date:string){
    resetDeck();
    setFilters({...initial,date,through:date});
    setKeyword("");
    setEventQuery("");
    setSource("All sources");
    selectView("browse");
    openTab("Events");
  }
  function openCommute(mode:string){
    const pinned=mode==="Transit"?places.find(p=>p.id==="passio-"+commute.stop):places.find(p=>p.category==="Parking"&&p.name===commute.deck);
    if(mode==="Transit"&&commute.stop)setStop(commute.stop);
    if(pinned)openPlace(pinned.id);
    else openMap(mode);
  }
  function openTab(t:Tab){if(t==="Schedule"){setScheduleDay("");setAddingClass(false)}if(t==="Map"){openMap("Places");return}setTab(t)}
  const busFeed=campus.value?.feeds.buses;
  const [filters, setFilters] = useState<Filters>(initial);
  const favorites=useFavoritePlaces();
  const [rankedList,setRankedList]=useState(false);
  const [keyword,setKeyword]=useState("");
  const [eventQuery,setEventQuery]=useState("");
  const [view,setView]=useState<"discover"|"browse">(()=>{try{return localStorage.getItem("ninerday.discovery.view")==="browse"?"browse":"discover"}catch{return "discover"}});
  const [reviewed,setReviewed]=useState<{event:CampusEvent;saved:boolean}[]>([]);
  const [previousPages,setPreviousPages]=useState<CampusEvent[]>([]);
  const [batch,setBatch]=useState<string[]>([]);
  function selectView(v:"browse"|"discover"){setView(v);try{localStorage.setItem("ninerday.discovery.view",v)}catch{}}
  function resetDeck(){setReviewed([]);setPreviousPages([]);setBatch([])}
  const [editor, setEditor] = useState(false);
  const [showInterests,setShowInterests]=useState(false);
  const [saved, setSaved] = useState(readSaved);
  const savedRef = useRef(saved);
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState<Search>({ state: "loading" });
  const [discovering,enableDiscovery]=useState(tab==="Events");
  useEffect(()=>{if(tab==="Events")enableDiscovery(true)},[tab]);
  useEffect(() => {
    if(!discovering)return;
    let current = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 45000);
    setSearch({ state: "loading" });
    recommend(
      eventQuery?{...filters,free_text:eventQuery}:filters,
      savedRef.current.map((e) => e.event_id),
      controller.signal,
      source==="All sources"?undefined:source==="Niner Engage"?"ninerengage":"campusevents",eventQuery?"search":view,batch,
    )
      .then((result) => {
        if (current) setSearch({ state: "ready", ...result });
      })
      .catch((err) => {
        if (current)
          setSearch({
            state: "error",
            message: controller.signal.aborted
              ? "The search timed out. Try again in a moment."
              : err instanceof TypeError
                ? "Couldn’t connect. Check your connection and try again."
                : err.message,
          });
      })
      .finally(() => clearTimeout(timer));
    return () => {
      current = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [discovering, filters, attempt, source, view, batch, eventQuery]);
  function toggle(event: CampusEvent) {
    const exists = saved.some((e) => e.event_id === event.event_id);
    if (!exists && saved.length >= 50) {
      setNotice("You can save up to 50 events. Remove one to save another.");
      return;
    }
    const next = exists
      ? saved.filter((e) => e.event_id !== event.event_id)
      : [event, ...saved];
    savedRef.current = next;
    setSaved(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setNotice(exists ? "Event removed from Saved." : "Event saved.");
    } catch {
      setNotice("Saved for this visit. Browser storage is unavailable.");
    }
  }
  const rows =
    tab === "Saved" ? saved : search.state === "ready" ? search.events.filter(e=>source==="All sources"||(source==="Niner Engage"?e.url?.includes("ninerengage.charlotte.edu"):e.url?.includes("campusevents.charlotte.edu"))) : [];
  const listMode=!!eventQuery||view==="browse"||rankedList;
  const listRows=tab==="Events"&&listMode?[...new Map([...previousPages,...rows].map(e=>[e.event_id,e])).values()]:rows;
  const dismissed=new Set(reviewed.map(r=>r.event.event_id));
  const card=rows.find(e=>!dismissed.has(e.event_id)&&!saved.some(s=>s.event_id===e.event_id));
  const interestMatch=card?.topics.find(t=>filters.interests.some(i=>i===t));
  const savedMatch=card?.topics.find(t=>saved.some(s=>s.topics.includes(t)));
  function swipe(event:CampusEvent,save:boolean){
    if(dismissed.has(event.event_id))return;
    if(save){if(saved.length>=50){setNotice("Saved is full. Remove an event to save another.");return}toggle(event)}
    setReviewed(r=>[...r,{event,saved:save}]);
  }
  function undoSwipe(){
    const last=reviewed.at(-1);if(!last)return;
    if(last.saved&&saved.some(s=>s.event_id===last.event.event_id))toggle(last.event);
    setReviewed(r=>r.slice(0,-1));setNotice("Swipe undone.");
  }
  const nav = (
    [
      ["Today", House], ["Events", Compass], ["Dining", Utensils], ["Map", CampusMap], ["Schedule", CalendarDays],
    ] as const
  ).map(([name, Icon]) => (
    <button
      key={name}
      className={tab === name ? "active" : ""}
      aria-current={tab === name ? "page" : undefined}
      onClick={() => {
        if(tab===name){
          if(name!=="Map")setTab(name);
          return;
        }
        openTab(name);
      }}
    >
      <Icon size={19} />
      {name}

    </button>
  ));
  return (
    <>
      <header>
        <div className="mast">
          <div className="brand">
            <span className="mark">
              <Sunrise size={23} />
            </span>
            <div className="wordmark">NinerDay</div>
          </div>
          <nav aria-label="Main">{nav}</nav><div className="head-actions"><button aria-label="Saved events" aria-current={tab==="Saved"?"page":undefined} onClick={()=>setTab("Saved")}><Bookmark size={20}/></button><button aria-label="About NinerDay" onClick={()=>setTab("About")}><Info size={19}/></button></div>
        </div>
      </header>
      <main data-page={tab.toLowerCase()}>
        {tab==="Today"&&<Today date={todayDate} setDate={setTodayDate} favorites={favorites} occupancy={occupancy} discoverEvents={()=>{resetDeck();setFilters(initial);setSource("All sources");setKeyword("");setEventQuery("");setRankedList(false);selectView("discover");openTab("Events")}} findEvents={findEvents} openPlace={openPlace} campus={campus} courses={courses} saved={saved} commute={commute} schedule={showSchedule} openMap={openCommute} openEvent={setDetail}/>}
        {tab==="Schedule"&&<Schedule initialDay={scheduleDay} adding={addingClass} courses={courses} update={updateCourses} onMap={openPlace}/>}
        {tab==="Dining"&&<Dining favorites={favorites} occupancy={occupancy} campus={campus} openPlace={openPlace}/>}
        {tab==="Map"&&<CampusMapView favorites={favorites} campus={campus} initialMode={mapMode} initialCategory={category} selected={place} choose={choose} stop={stop} setStop={setStop} close={()=>setTab(mapReturn.current)}/>}
        {tab === "Events" && (
            <section className="events-controls" aria-label="Event discovery">
              <div className="events-mast">
                <h1 className="page-title">Events</h1>
                <form className="events-search" role="search" onSubmit={e=>{
                  e.preventDefault();
                  resetDeck();
                  setEventQuery(keyword.trim());
                }}>
                  <div className="events-search-field">
                    <SearchIcon size={18} aria-hidden="true"/>
                    <input type="text" enterKeyHint="search" maxLength={1000} aria-label="Search events"
                      placeholder="Find campus events" value={keyword} onChange={e=>{
                        setKeyword(e.target.value);
                        if(!e.target.value.trim()&&eventQuery){resetDeck();setEventQuery("")}
                      }}/>
                    {keyword&&<button type="button" aria-label="Clear search" onClick={()=>{resetDeck();setKeyword("");setEventQuery("")}}><X size={18}/></button>}
                  </div>
                  <Button type="submit">Search</Button>
                </form>
              </div>
              <div className="events-modes-line">
                <div className="events-mode" role="group" aria-label="Event view">
                  <button aria-pressed={!eventQuery&&view==="discover"&&!rankedList} onClick={()=>{if(view!=="discover"||eventQuery)resetDeck();setKeyword("");setEventQuery("");setRankedList(false);selectView("discover")}}><Sparkles size={17}/> For You</button>
                  <button aria-pressed={!eventQuery&&view==="discover"&&rankedList} onClick={()=>{if(view!=="discover"||eventQuery)resetDeck();setKeyword("");setEventQuery("");setRankedList(true);selectView("discover")}}><List size={17}/> Ranked List</button>
                  <button aria-pressed={!eventQuery&&view==="browse"} onClick={()=>{if(view!=="browse"||eventQuery)resetDeck();setKeyword("");setEventQuery("");setRankedList(false);selectView("browse")}}><CalendarDays size={17}/> By Date</button>
                </div>
              </div>
              <div className="events-filter-row">
                <button aria-pressed={filters.free_food_only} onClick={()=>{resetDeck();setFilters({...filters,free_food_only:!filters.free_food_only})}}><Utensils size={16}/> Free Food</button>
                <select aria-label="Event dates" value={filters.date&&filters.date!==todayET()?"custom":filters.through||""} onChange={e=>{if(e.target.value==="custom"){setEditor(true);return}resetDeck();setFilters({...filters,date:e.target.value?todayET():"",through:e.target.value})}}>
                  <option value="">Any date</option><option value={todayET()}>Today only</option>
                  <option value={core.addDays(todayET(),6)}>Next 7 days</option><option value={core.addDays(todayET(),29)}>Next 30 days</option>
                  {filters.through&&filters.date===todayET()&&![todayET(),core.addDays(todayET(),6),core.addDays(todayET(),29)].includes(filters.through)&&<option value={filters.through}>Selected dates</option>}
                  <option value="custom">Custom dates</option>
                </select>
                <Button variant="outline" onClick={() => setEditor(true)}><SlidersHorizontal size={16}/> Filters</Button>
              </div>
              {filters.through&&<p className="event-window">{filters.date===filters.through?"Showing "+formatET(filters.through+"T12:00:00Z",{weekday:"long",month:"short",day:"numeric"}):"Showing your selected dates"} <button onClick={()=>{resetDeck();setFilters({...filters,date:"",through:""})}}>Clear dates</button></p>}
              {!eventQuery&&<div className="event-interest-section">
                <button className="event-interest-toggle" type="button" aria-expanded={showInterests} aria-controls="event-interests"
                  onClick={()=>setShowInterests(!showInterests)}>Interests{filters.interests.length>0?" ("+filters.interests.length+")":""}</button>
                <div id="event-interests" className="chips topic-scroll" aria-label="Event interests" data-expanded={showInterests}>
                {topics.map((t) => {
                  const on = filters.interests.includes(t);
                  return (
                    <button
                      key={t}
                      aria-pressed={on}
                      onClick={() => {resetDeck();
                        setFilters({
                          ...filters,
                          interests: on
                            ? filters.interests.filter((i) => i !== t)
                            : [...filters.interests, t],
                        })}}
                    >
                      {on && <Check size={14} />} {t}
                    </button>
                  );
                })}
              </div></div>}
            </section>
        )}
        {((tab === "Events") || tab === "Saved") && (
          <section
            className="results"
            aria-label={tab === "Saved" ? "Saved events" : eventQuery ? "Search results" : view==="browse" ? "Upcoming events" : "Ranked events"}
          >
            <div className="section-line">
              <h2>
                {tab === "Saved" ? "Saved events" : eventQuery ? <>Results for <span>“{eventQuery}”</span></> : view==="discover" ? (rankedList?"Ranked recommendations":"Swipe recommendations") : "Upcoming events"}
              </h2>
              {(tab === "Saved" || (listMode&&search.state === "ready")) && (
                <span className="count">
                  {listRows.length} {listRows.length === 1 ? "event" : "events"}
                </span>
              )}
            </div>
            {(tab === "Events") && search.state === "loading" ? (
              <div role="status" className="state">
                <span className="spinner" /> Finding events…
              </div>
            ) : (tab === "Events") && search.state === "error" ? (
              <div role="alert" className="state">
                {search.message}
                <Button
                  variant="outline"
                  onClick={() => setAttempt((n) => n + 1)}
                >
                  Retry search
                </Button>
              </div>
            ) : tab==="Events" && view==="discover" && !listMode && (rows.length>0||batch.length>0) ? (
              card?<SwipeDeck key={card.event_id} event={card} interestMatch={card.match_reason??(interestMatch?"You selected "+interestMatch+" as an interest. This event has that topic.":savedMatch?"Shares the "+savedMatch+" topic with one of your saved events.":undefined)} details={()=>setDetail(card)} save={()=>swipe(card,true)} skip={()=>swipe(card,false)} undo={reviewed.length?undoSwipe:undefined}/>:
              <div className="state"><h3>You’re caught up</h3>{search.state==="ready"&&search.more&&batch.length+reviewed.length<=2000&&<Button onClick={()=>{setBatch([...new Set([...batch,...reviewed.map(r=>r.event.event_id)])]);setReviewed([])}}>Find more events</Button>}{reviewed.length>0&&<Button variant="outline" onClick={undoSwipe}>Undo last swipe</Button>}<Button variant="outline" onClick={()=>setTab("Saved")}>Open Saved</Button></div>
            ) : listRows.length === 0 ? (
              <div className="state">
                {tab === "Saved"
                  ? "Save an event to find it here."
                  : filters.free_food_only?"No matching events advertise free food.":eventQuery?"No events found. Try a shorter search or a wider date range.":"No events match these filters."}
                <Button
                  variant="outline"
                  onClick={() =>
                    tab === "Saved" ? openTab("Events") : setEditor(true)
                  }
                >
                  {tab === "Saved" ? "Discover events" : "Change filters"}
                </Button>
              </div>
            ) : (
              <><ol className="event-list">
                {listRows.map((event) => (
                  <EventRow
                    key={event.event_id}
                    event={event}
                    saved={saved.some((e) => e.event_id === event.event_id)}
                    show={()=>setDetail(event)}
                    calendar={tab==="Saved"?()=>downloadCalendar(event):undefined}
                    toggle={() => toggle(event)}
                  />
                ))}
              </ol>{tab==="Events"&&listMode&&search.state==="ready"&&search.more&&listRows.length<=2000&&<Button variant="outline" onClick={()=>{setPreviousPages(listRows);setBatch(listRows.map(e=>e.event_id))}}>Show more events</Button>}</>
            )}
          {tab==="Events"&&view==="discover"&&!eventQuery&&<details className="match-explanation"><summary>How event ranking works</summary><p>{search.state==="ready"&&search.model==="minilm_hybrid"
            ?"MiniLM compares the meaning of event descriptions with your preferences and saved events. Shared topics add weight, and repeated events move down to make room for variety."
            :"The trained model scores events in the first two weeks using your interests, search words, saved events, and listing details."} Later matches appear by date. The Free Food filter checks wording from event organizers.</p></details>}
          </section>
        )}
        {tab === "About" && (
          <article className="about">

            <h1 className="page-title">About NinerDay</h1>
            <p>An unofficial student companion for UNC Charlotte, built by Group 13 for DTSC 3602.</p>
            <Facilities campus={campus}/>
            <h2>Campus calendars</h2>
            <p>Listings come from Niner Engage and the UNC Charlotte Campus Events calendar. The guide checks for updates every ten minutes while in use. Open an event title for the organizer’s latest details.</p>
            {search.state === "ready" && Object.entries(search.sources).map(([source, stamp]) =>
              <p key={source}>{source === "campusevents" ? "Campus Events" : "Niner Engage"} checked {formatET(stamp, {month:"short", day:"numeric", hour:"numeric", minute:"2-digit", timeZoneName:"short"})}.</p>)}
            <h2>Finding events</h2>
            <p>In Events, open How event ranking works under For you for details about recommendations.</p>
            <p>
              Saved events stay in this browser. Their IDs are included in your
              next search.
            </p>
          </article>
        )}
        {tab === "About" && (
          <section className="campus-tools" aria-labelledby="campus-heading">
            <h2 id="campus-heading">Campus resources</h2>
            <div className="resource-list">
              {resources.map(([name, detail, href, Icon]) => (
                <a key={href} href={href} target="_blank" rel="noreferrer">
                  <Icon size={23} aria-hidden="true" />
                  <span><strong>{name}</strong><small>{detail}</small></span>
                  <ArrowUpRight size={16} aria-hidden="true" />
                </a>
              ))}
            </div>
          </section>
        )}
        {detail&&<dialog className="event-dialog" ref={detailRef} onClose={()=>setDetail(null)}><div className="dialog-head"><span className="eyebrow">{detail.url?.includes("ninerengage")?"Niner Engage":"Campus Events"}</span><button aria-label="Close event" onClick={()=>setDetail(null)}><X size={20}/></button></div>{detail.image_url?.startsWith("https://")&&<img src={detail.image_url} alt="" onError={e=>{e.currentTarget.hidden=true}}/>}<h2>{detail.title}</h2>{hasFreeFood(detail.title,detail.description)&&<span className="free-food-tag">Free food</span>}<p>{formatET(detail.start_at,{weekday:"long",month:"long",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"})}</p><p>{detail.location||"Location not listed"}</p>{detail.description&&<p className="event-description">{detail.description}</p>}<div className="tags">{detail.topics.map(t=><span key={t}>{t}</span>)}</div><div className="actions"><Button onClick={()=>toggle(detail)}><Bookmark size={16}/>{saved.some(x=>x.event_id===detail.event_id)?"Unsave event":"Save event"}</Button>{detail.url&&/^https?:\/\//i.test(detail.url)&&<a href={detail.url} target="_blank" rel="noreferrer">Official event page ↗</a>}</div></dialog>}
        {notice && (
          <div className="toast" role="status">
            {notice}
            <button aria-label="Dismiss message" onClick={() => setNotice("")}>
              <X size={15} />
            </button>
          </div>
        )}
        {editor && (
          <FiltersDialog
            filters={filters}
            source={source} changeSource={setSource}
            apply={f=>{resetDeck();setFilters(f)}}
            close={() => setEditor(false)}
          />
        )}
      </main>
      <nav className="mobile-tabs" aria-label="Mobile navigation">
        {nav}
      </nav>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
