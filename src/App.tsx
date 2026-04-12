import logo from "./assets/logo.png"
import { useState, useEffect, useMemo, useRef } from "react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Input } from "@/components/ui/input";
import { LogOut, Send, Loader2, ChevronLeft, ChevronRight } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { Toaster } from "@/components/ui/sonner";
import { toast } from "sonner";
import { supabase } from "../lib/supabase";
import { 
  format, 
  startOfMonth, 
  endOfMonth, 
  startOfWeek, 
  endOfWeek, 
  eachDayOfInterval, 
  isSameMonth, 
  isSameDay, 
  addMonths, 
  subMonths,
  isToday,
  parseISO,
  startOfDay,
  endOfDay,
  addWeeks,
  subWeeks,
  addDays,
  subDays,
  eachHourOfInterval,
  differenceInMinutes,
  addMinutes,
} from "date-fns";

interface CalendarEvent {
  id: string;
  summary: string;
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
  location?: string;
  description?: string;
}

function getEventTimelineSegment(
  event: CalendarEvent,
  day: Date
): { top: number; height: number } | null {
  if (!event.start.dateTime) return null;
  const start = parseISO(event.start.dateTime);
  const end = event.end.dateTime
    ? parseISO(event.end.dateTime)
    : addMinutes(start, 60);
  const dayStart = startOfDay(day);
  const dayEnd = endOfDay(day);
  if (end <= dayStart || start >= dayEnd) return null;
  const segStart = start < dayStart ? dayStart : start;
  const segEnd = end > dayEnd ? dayEnd : end;
  const durationMins = differenceInMinutes(segEnd, segStart);
  if (durationMins <= 0) return null;
  const top =
    segStart.getHours() * 60 + segStart.getMinutes() + segStart.getSeconds() / 60;
  const height = Math.max(durationMins, 18);
  return { top, height };
}

function getTimedEventsOverlappingDay(day: Date, allEvents: CalendarEvent[]): CalendarEvent[] {
  return allEvents.filter(event => {
    if (!event.start.dateTime) return false;
    const start = parseISO(event.start.dateTime);
    const end = event.end.dateTime ? parseISO(event.end.dateTime) : addMinutes(start, 60);
    const dayStart = startOfDay(day);
    const dayEnd = endOfDay(day);
    return start < dayEnd && end > dayStart;
  });
}

function formatEventTimeRange(event: CalendarEvent): string | null {
  if (!event.start.dateTime) return null;
  const start = parseISO(event.start.dateTime);
  if (event.end.dateTime) {
    const end = parseISO(event.end.dateTime);
    return `${format(start, "h:mm a")} – ${format(end, "h:mm a")}`;
  }
  return format(start, "h:mm a");
}

const MINUTES_PER_DAY = 24 * 60;

interface Message {
  role: "user" | "model";
  parts: { text: string }[];
}

interface UserProfile {
  name: string;
  email: string;
  picture?: string;
}

type ViewMode = "day" | "week" | "month";

const N8N_CHAT_WEBHOOK =
  "http://localhost:5678/webhook/7648e644-7c70-4817-844c-474110efc3d7/chat";

function extractN8nChatReply(data: unknown): string | null {
  if (data == null) return null;
  if (typeof data === "string") return data;
  if (typeof data !== "object") return null;
  const rec = data as Record<string, unknown>;
  for (const key of ["output", "text", "message", "response"] as const) {
    const v = rec[key];
    if (typeof v === "string" && v.trim()) return v;
  }
  if (rec.data && typeof rec.data === "object") {
    const inner = rec.data as Record<string, unknown>;
    for (const key of ["output", "text", "message"] as const) {
      const v = inner[key];
      if (typeof v === "string" && v.trim()) return v;
    }
  }
  return null;
}

export default function App() {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [n8nSessionId, setN8nSessionId] = useState(() => crypto.randomUUID());
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [isFetchingEvents, setIsFetchingEvents] = useState(false);
  const [currentDate, setCurrentDate] = useState(new Date());
  const [viewMode, setViewMode] = useState<ViewMode>("day");
  const [now, setNow] = useState(new Date());
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const dayScrollRef = useRef<HTMLDivElement>(null);

  const calendarDays = useMemo(() => {
    if (viewMode === "month") {
      const monthStart = startOfMonth(currentDate);
      const monthEnd = endOfMonth(monthStart);
      return eachDayOfInterval({ start: startOfWeek(monthStart), end: endOfWeek(monthEnd) });
    } else if (viewMode === "week") {
      return eachDayOfInterval({ start: startOfWeek(currentDate), end: endOfWeek(currentDate) });
    } else {
      return [currentDate];
    }
  }, [currentDate, viewMode]);

  const hours = useMemo(() => {
    return eachHourOfInterval({
      start: startOfDay(currentDate),
      end: endOfDay(currentDate)
    });
  }, [currentDate]);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const isCurrentWeek = calendarDays.some(day => isSameDay(day, now));
    if ((viewMode === 'day' || viewMode === 'week') && isCurrentWeek && dayScrollRef.current) {
      const top = (now.getHours() * 60) + now.getMinutes() - 100;
      dayScrollRef.current.scrollTo({ top, behavior: 'smooth' });
    }
  }, [viewMode, currentDate, calendarDays]);

  useEffect(() => {
    checkAuthStatus();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setIsAuthenticated(!!session);
      if (session?.user) {
        setUserProfile({
          name: session.user.user_metadata?.full_name || "",
          email: session.user.email || "",
          picture: session.user.user_metadata?.avatar_url || "",
        });
      } else {
        setUserProfile(null);
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (isAuthenticated) {
      fetchEvents();
    }
  }, [isAuthenticated, currentDate, viewMode]);

  const checkAuthStatus = async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      setIsAuthenticated(!!session);
      if (session?.user) {
        setUserProfile({
          name: session.user.user_metadata?.full_name || "",
          email: session.user.email || "",
          picture: session.user.user_metadata?.avatar_url || "",
        });
      }
    } catch {
      setIsAuthenticated(false);
    }
  };

  const handleConnect = async () => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        scopes: "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly",
        redirectTo: window.location.origin,
      }
    });
    if (error) toast.error("Failed to connect with Google.");
  };

  const handleLogout = async () => {
    await supabase.auth.signOut();
    setIsAuthenticated(false);
    setEvents([]);
    setMessages([]);
    setN8nSessionId(crypto.randomUUID());
    setUserProfile(null);
    toast.info("Logged out successfully.");
  };

  const fetchEvents = async () => {
  setIsFetchingEvents(true);
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const accessToken = session?.provider_token;
    if (!accessToken) return;

    let timeMin, timeMax;
    if (viewMode === "month") {
      timeMin = startOfMonth(currentDate).toISOString();
      timeMax = endOfMonth(currentDate).toISOString();
    } else if (viewMode === "week") {
      timeMin = startOfWeek(currentDate).toISOString();
      timeMax = endOfWeek(currentDate).toISOString();
    } else {
      timeMin = startOfDay(currentDate).toISOString();
      timeMax = endOfDay(currentDate).toISOString();
    }
    const res = await fetch(`/api/calendar/events?timeMin=${timeMin}&timeMax=${timeMax}`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (res.ok) setEvents(await res.json());
  } catch { console.error("Failed to fetch events"); }
  finally { setIsFetchingEvents(false); }
};

  const handleSendMessage = async () => {
    if (!input.trim() || isLoading) return;
    const userText = input.trim();
    const userMessage: Message = { role: "user", parts: [{ text: userText }] };
    setMessages(prev => [...prev, userMessage]);
    setInput("");
    setIsLoading(true);
    try {
      const res = await fetch(N8N_CHAT_WEBHOOK, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatInput: userText, sessionId: n8nSessionId }),
      });
      const raw = await res.text();
      let data: unknown;
      try {
        data = raw ? JSON.parse(raw) : null;
      } catch {
        throw new Error(raw.slice(0, 200) || "Invalid JSON");
      }
      if (!res.ok) throw new Error(typeof data === "object" && data && "message" in data ? String((data as { message?: unknown }).message) : raw.slice(0, 200));
      if (typeof data === "object" && data && "sessionId" in data) {
        const sid = (data as { sessionId: unknown }).sessionId;
        if (typeof sid === "string" && sid) setN8nSessionId(sid);
      }
      const reply = extractN8nChatReply(data);
      if (reply == null) throw new Error("Unexpected response shape");
      setMessages(prev => [...prev, { role: "model", parts: [{ text: reply }] }]);
      fetchEvents();
    } catch {
      setMessages(prev => [...prev, { role: "model", parts: [{ text: "Failed to respond." }] }]);
      toast.error("AI failed to respond.");
    } finally {
      setIsLoading(false);
    }
  };
  const navigate = (direction: number) => {
    if (viewMode === "month") setCurrentDate(prev => direction > 0 ? addMonths(prev, 1) : subMonths(prev, 1));
    else if (viewMode === "week") setCurrentDate(prev => direction > 0 ? addWeeks(prev, 1) : subWeeks(prev, 1));
    else setCurrentDate(prev => direction > 0 ? addDays(prev, 1) : subDays(prev, 1));
  };

  const getEventsForDay = (day: Date) => events.filter(event => {
    const eventDate = event.start.dateTime ? parseISO(event.start.dateTime) : parseISO(event.start.date!);
    return isSameDay(eventDate, day);
  });

  const getInitial = () => {
    if (userProfile?.name) return userProfile.name.charAt(0).toUpperCase();
    if (userProfile?.email) return userProfile.email.charAt(0).toUpperCase();
    return "?";
  };

  if (isAuthenticated === null) {
    return (
      <div className="flex items-center justify-center h-screen bg-[#F8F9FA]">
        <Loader2 className="w-8 h-8 animate-spin text-[#212529]" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="flex flex-col items-center justify-center h-screen bg-[#F8F9FA] p-4 text-center">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-md w-full flex flex-col items-center gap-8"  // ← items-center + gap instead of space-y-8
        >
          <img src={logo} alt="Ctrl+ADHD" className="w-40 h-40" />  {/* ← removed the wrapping div with mb-12 */}
          <p className="text-2xl text-[#212529]/60 font-sans font-semibold text-center whitespace-nowrap">
            Stop planning. Start doing. Take control.
          </p>
          <Button
            onClick={handleConnect}
            className="w-full h-14 bg-[#212529] text-white hover:bg-[#212529]/90 rounded-xl font-sans font-semibold text-base flex items-center justify-center gap-3"
          >
            <svg width="20" height="20" viewBox="0 0 48 48" fill="none">
            <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.1 8 2.9l5.7-5.7C34.5 6.5 29.5 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.2-.1-2.4-.4-3.5z"/>
            <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 16 19 13 24 13c3.1 0 5.8 1.1 8 2.9l5.7-5.7C34.5 6.5 29.5 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
            <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.3 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8H6.3C9.7 35.7 16.3 44 24 44z"/>
            <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.3-2.3 4.2-4.3 5.6l6.2 5.2C41 35.7 44 30.3 44 24c0-1.2-.1-2.4-.4-3.5z"/>
          </svg>
          Continue with Google
        </Button>
        <p className="text-xs text-[#212529]/30 text-center">
          By continuing, you agree to let CTRL+ADHD access your Google Calendar
        </p>
      </motion.div>
    </div>
  );
}

  return (
    <div className="flex flex-col h-screen bg-[#F8F9FA] text-[#212529] font-sans">
      <header className="flex items-center justify-between px-6 py-3 sticky top-0 z-20 bg-[#F8F9FA]">
        <div className="flex items-center">
          <img src={logo} alt="Ctrl+ADHD" className="w-12 h-12" />
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center bg-[#212529]/5 p-1 rounded-xl">
            {(['day', 'week', 'month'] as ViewMode[]).map(mode => (
              <Button
                key={mode}
                variant="ghost"
                size="sm"
                onClick={() => setViewMode(mode)}
                className={`relative h-8 px-4 text-[10px] font-bold uppercase tracking-wider transition-colors z-10 ${
                  viewMode === mode ? 'text-white' : 'text-[#212529]/40 hover:text-[#212529]'
                }`}
              >
                {viewMode === mode && (
                  <motion.div
                    layoutId="active-pill"
                    className="absolute inset-0 bg-[#212529] rounded-lg shadow-sm -z-10"
                    transition={{ type: "spring", bounce: 0.2, duration: 0.6 }}
                  />
                )}
                {mode}
              </Button>
            ))}
          </div>
          <div className="flex items-center gap-1 bg-[#212529]/5 p-1 rounded-xl">
            <Button variant="ghost" size="icon" onClick={() => navigate(-1)} className="h-8 w-8">
              <ChevronLeft className="w-4 h-4" />
            </Button>
            <span className="text-sm font-semibold min-w-[120px] text-center">
              {viewMode === 'day' ? format(currentDate, "MMM d, yyyy") : format(currentDate, "MMMM yyyy")}
            </span>
            <Button variant="ghost" size="icon" onClick={() => navigate(1)} className="h-8 w-8">
              <ChevronRight className="w-4 h-4" />
            </Button>
          </div>
          <Button variant="ghost" size="icon" onClick={handleLogout} title="Log out">
            <LogOut className="w-4 h-4" />
          </Button>
          {userProfile?.picture ? (
            <img
              src={userProfile.picture}
              alt={userProfile.name}
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-full object-cover cursor-pointer border border-[#212529]/10"
              title={userProfile.name}
            />
          ) : (
            <div
              className="w-8 h-8 rounded-full bg-[#212529] flex items-center justify-center text-white text-xs font-bold cursor-pointer"
              title={userProfile?.name || "Profile"}
            >
              {getInitial()}
            </div>
          )}
        </div>
      </header>

      <main className="flex-1 overflow-hidden flex flex-col max-w-5xl mx-auto w-full px-6 py-4 gap-4">
        <section className="flex-[3] flex flex-col border border-[#212529]/10 rounded-2xl bg-white overflow-hidden shadow-sm">
          <div className="overflow-auto h-full relative" ref={dayScrollRef}>
            <div className="sticky top-0 z-20 grid grid-cols-[64px_1fr] border-b border-[#212529]/10 bg-[#F8F9FA]">
              {viewMode === 'month' ? (
                <div className="col-span-2 grid grid-cols-7">
                  {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => (
                    <div key={day} className="py-3 text-center text-[10px] font-bold uppercase tracking-widest text-[#212529]/40">
                      {day}
                    </div>
                  ))}
                </div>
              ) : viewMode === 'week' ? (
                <>
                  <div className="w-16 border-r border-[#212529]/5" />
                  <div className="grid grid-cols-7">
                    {calendarDays.map((day, i) => (
                      <div key={i} className="py-2 text-center flex flex-col gap-0.5 border-r border-[#212529]/5">
                        <span className="text-[8px] font-bold uppercase tracking-widest text-[#212529]/30">{format(day, "EEE")}</span>
                        <span className={`text-[10px] font-bold mx-auto w-5 h-5 flex items-center justify-center rounded-full ${isToday(day) ? 'bg-[#212529] text-white' : 'text-[#212529]/60'}`}>
                          {format(day, "d")}
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <div className="w-16 border-r border-[#212529]/5" />
                  <div className="py-2 text-center text-[10px] font-bold uppercase tracking-widest text-[#212529]/40">
                    {format(currentDate, "EEEE")}
                  </div>
                </>
              )}
            </div>

            {viewMode === 'day' ? (
              <div className="relative flex">
                {isSameDay(currentDate, now) && (
                  <div
                    className="absolute left-16 right-0 border-t-2 border-red-500 z-30 flex justify-start items-center pointer-events-none"
                    style={{ top: `${(now.getHours() * 60) + now.getMinutes()}px` }}
                  >
                    <span className="bg-red-500 text-white text-[8px] font-bold px-1.5 py-0.5 rounded-r">{format(now, "h:mm a")}</span>
                  </div>
                )}
                <div className="w-16 flex-none flex flex-col border-r border-[#212529]/5 bg-[#F8F9FA]/30">
                  {hours.map((hour, i) => (
                    <div key={i} className="h-[60px] flex items-start justify-center border-b border-[#212529]/5 pt-0.5 shrink-0">
                      <span className="text-[10px] font-mono text-[#212529]/40">{format(hour, "h a")}</span>
                    </div>
                  ))}
                </div>
                <div className="flex-1 relative border-b border-[#212529]/5" style={{ height: MINUTES_PER_DAY }}>
                  {hours.map((_, i) => (
                    <div
                      key={i}
                      className="absolute left-0 right-0 border-b border-[#212529]/5 pointer-events-none"
                      style={{ top: i * 60, height: 60 }}
                    />
                  ))}
                  {getTimedEventsOverlappingDay(currentDate, events).map(event => {
                    const seg = getEventTimelineSegment(event, currentDate);
                    if (!seg) return null;
                    const range = formatEventTimeRange(event);
                    return (
                      <div
                        key={event.id}
                        className="absolute left-1 right-1 z-20 overflow-hidden rounded border-l-2 border-[#212529] bg-[#212529]/5 px-1.5 py-1 text-[9px] font-medium leading-tight shadow-sm"
                        style={{ top: seg.top, height: seg.height, minHeight: 18 }}
                        title={range ? `${event.summary} (${range})` : event.summary}
                      >
                        <div className="truncate">{event.summary}</div>
                        {range && <div className="text-[8px] font-normal opacity-70">{range}</div>}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : viewMode === 'week' ? (
              <div className="relative flex">
                {calendarDays.some(day => isSameDay(day, now)) && (
                  <div
                    className="absolute left-16 right-0 border-t-2 border-red-500 z-30 flex justify-start items-center pointer-events-none"
                    style={{ top: `${(now.getHours() * 60) + now.getMinutes()}px` }}
                  >
                    <span className="bg-red-500 text-white text-[8px] font-bold px-1.5 py-0.5 rounded-r">{format(now, "h:mm a")}</span>
                  </div>
                )}
                <div className="w-16 flex-none flex flex-col border-r border-[#212529]/5 bg-[#F8F9FA]/30">
                  {hours.map((hour, i) => (
                    <div key={i} className="h-[60px] flex items-start justify-center border-b border-[#212529]/5 pt-0.5 shrink-0">
                      <span className="text-[10px] font-mono text-[#212529]/40">{format(hour, "h a")}</span>
                    </div>
                  ))}
                </div>
                <div className="flex-1 relative border-b border-[#212529]/5" style={{ height: MINUTES_PER_DAY }}>
                  {hours.map((_, i) => (
                    <div
                      key={i}
                      className="absolute left-0 right-0 border-b border-[#212529]/5 pointer-events-none"
                      style={{ top: i * 60, height: 60 }}
                    />
                  ))}
                  <div className="absolute inset-0 grid grid-cols-7">
                    {calendarDays.map((day, j) => (
                      <div
                        key={day.toString()}
                        className={`relative border-r border-[#212529]/5 ${j === 6 ? "border-r-0" : ""} ${isToday(day) ? "bg-blue-50/20" : ""}`}
                      >
                        {getTimedEventsOverlappingDay(day, events).map(event => {
                          const seg = getEventTimelineSegment(event, day);
                          if (!seg) return null;
                          const range = formatEventTimeRange(event);
                          return (
                            <div
                              key={`${event.id}-${j}`}
                              className="absolute left-0.5 right-0.5 z-20 overflow-hidden rounded border-l-2 border-[#212529] bg-[#212529]/5 px-1 py-0.5 text-[8px] font-medium leading-tight shadow-sm"
                              style={{ top: seg.top, height: seg.height, minHeight: 16 }}
                              title={range ? `${event.summary} (${range})` : event.summary}
                            >
                              <div className="truncate">{event.summary}</div>
                              {range && <div className="text-[7px] font-normal opacity-70 leading-tight">{range}</div>}
                            </div>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-7 h-full">
                {calendarDays.map(day => (
                  <div
                    key={day.toString()}
                    className={`p-2 border-r border-b border-[#212529]/5 min-h-[90px] transition-colors ${!isSameMonth(day, currentDate) ? 'opacity-30' : 'bg-white'} ${isToday(day) ? 'bg-blue-50/30' : ''}`}
                  >
                    <span className={`text-[10px] font-bold ${isToday(day) ? 'bg-[#212529] text-white w-5 h-5 flex items-center justify-center rounded-full' : 'text-[#212529]/60'}`}>
                      {format(day, "d")}
                    </span>
                    <div className="space-y-1 mt-1">
                      {getEventsForDay(day).map(event => {
                        const range = formatEventTimeRange(event);
                        return (
                          <div
                            key={event.id}
                            className="text-[9px] p-1.5 bg-[#212529]/5 rounded border-l-2 border-[#212529] font-medium"
                            title={range ? `${event.summary} (${range})` : event.summary}
                          >
                            <div className="truncate">{event.summary}</div>
                            {range && <div className="text-[8px] font-normal opacity-60 mt-0.5 leading-tight">{range}</div>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="flex-[1] flex flex-col gap-3 overflow-hidden">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Input
                placeholder="Ask me to schedule something..."
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
                className="h-12 rounded-xl border-[#212529]/10 bg-white focus:ring-[#212529] pr-10"
              />
              {isLoading && (
                <div className="absolute right-3 top-1/2 -translate-y-1/2">
                  <Loader2 className="w-4 h-4 animate-spin text-[#212529]/20" />
                </div>
              )}
            </div>
            <Button
              onClick={handleSendMessage}
              disabled={isLoading || !input.trim()}
              className="h-12 w-12 bg-[#212529] text-white hover:bg-[#212529]/90 rounded-xl shrink-0"
            >
              <Send className="w-4 h-4" />
            </Button>
          </div>

          <ScrollArea className="flex-1">
            <div className="space-y-4 pb-2">
              <AnimatePresence initial={false}>
                {Array.from({ length: Math.ceil(messages.length / 2) }, (_, i) => {
                  const pairIndex = messages.length - 1 - (i * 2);
                  const aiMsg = messages[pairIndex];
                  const userMsg = messages[pairIndex - 1];
                  return (
                    <motion.div key={i} initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-col gap-3 border-b border-[#212529]/5 pb-4 last:border-0">
                      {userMsg && (
                        <div className="flex flex-col gap-1">
                          <span className="text-[10px] font-bold uppercase tracking-widest text-[#212529]/30">You</span>
                          <p className="text-sm text-[#212529]/60 leading-relaxed whitespace-pre-wrap">{userMsg.parts[0].text}</p>
                        </div>
                      )}
                      {aiMsg && (
                        <div className="flex flex-col gap-1">
                          <span className="text-[10px] font-bold uppercase tracking-widest text-[#212529]/30">Assistant</span>
                          <p className={`text-sm leading-relaxed whitespace-pre-wrap ${aiMsg.parts[0].text === "Failed to respond." ? "text-red-400/60 italic" : "text-[#212529]/60"}`}>
                            {aiMsg.parts[0].text}
                          </p>
                        </div>
                      )}
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          </ScrollArea>
        </section>
      </main>
      <Toaster position="top-center" />
    </div>
  );
}