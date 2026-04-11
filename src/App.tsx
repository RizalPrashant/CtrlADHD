import { useState, useEffect, useMemo, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Calendar, MessageSquare, LogOut, Settings, Calendar as CalendarIcon, Send, User, Bot, Loader2, Plus, ChevronLeft, ChevronRight, LayoutGrid, List, Clock } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { Toaster } from "@/components/ui/sonner";
import { toast } from "sonner";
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
  isWithinInterval,
  setHours,
  setMinutes,
  setSeconds
} from "date-fns";

interface Message {
  role: "user" | "model";
  parts: { text: string }[];
}

interface CalendarEvent {
  id: string;
  summary: string;
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
  location?: string;
  description?: string;
}

type ViewMode = "day" | "week" | "month";

export default function App() {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [isFetchingEvents, setIsFetchingEvents] = useState(false);
  const [currentDate, setCurrentDate] = useState(new Date());
  const [viewMode, setViewMode] = useState<ViewMode>("month");
  const [now, setNow] = useState(new Date());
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
  }, []);

  useEffect(() => {
    if (isAuthenticated) {
      fetchEvents();
    }
  }, [isAuthenticated, currentDate, viewMode]);

  const checkAuthStatus = async () => {
    try {
      const res = await fetch("/api/auth/status");
      const data = await res.json();
      setIsAuthenticated(data.isAuthenticated);
    } catch (error) {
      console.error("Auth check failed:", error);
      setIsAuthenticated(false);
    }
  };

  const handleConnect = async () => {
    try {
      const res = await fetch("/api/auth/url");
      const { url } = await res.json();
      const authWindow = window.open(url, "oauth_popup", "width=600,height=700");
      
      if (!authWindow) {
        toast.error("Popup blocked. Please allow popups to connect.");
        return;
      }

      const handleMessage = (event: MessageEvent) => {
        if (event.data?.type === "OAUTH_AUTH_SUCCESS") {
          setIsAuthenticated(true);
          toast.success("Successfully connected to Google Calendar!");
          window.removeEventListener("message", handleMessage);
        }
      };
      window.addEventListener("message", handleMessage);
    } catch (error) {
      toast.error("Failed to start authentication.");
    }
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setIsAuthenticated(false);
    setEvents([]);
    setMessages([]);
    toast.info("Logged out successfully.");
  };

  const fetchEvents = async () => {
    setIsFetchingEvents(true);
    try {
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
      
      const res = await fetch(`/api/calendar/events?timeMin=${timeMin}&timeMax=${timeMax}`);
      if (res.ok) {
        const data = await res.json();
        setEvents(data);
      }
    } catch (error) {
      console.error("Failed to fetch events:", error);
    } finally {
      setIsFetchingEvents(false);
    }
  };

  const handleSendMessage = async () => {
    if (!input.trim() || isLoading) return;

    const userMessage: Message = { role: "user", parts: [{ text: input }] };
    setMessages((prev) => [...prev, userMessage]);
    setInput("");
    setIsLoading(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: input,
          history: messages,
        }),
      });

      if (!res.ok) throw new Error("Chat failed");

      const data = await res.json();
      const aiMessage: Message = { role: "model", parts: [{ text: data.text }] };
      setMessages((prev) => [...prev, aiMessage]);
      
      fetchEvents();
    } catch (error) {
      const aiErrorMessage: Message = { role: "model", parts: [{ text: "Failed to respond." }] };
      setMessages((prev) => [...prev, aiErrorMessage]);
      toast.error("AI failed to respond.");
    } finally {
      setIsLoading(false);
    }
  };

  const navigate = (direction: number) => {
    if (viewMode === "month") {
      setCurrentDate(prev => direction > 0 ? addMonths(prev, 1) : subMonths(prev, 1));
    } else if (viewMode === "week") {
      setCurrentDate(prev => direction > 0 ? addWeeks(prev, 1) : subWeeks(prev, 1));
    } else {
      setCurrentDate(prev => direction > 0 ? addDays(prev, 1) : subDays(prev, 1));
    }
  };

  const getEventsForDay = (day: Date) => {
    return events.filter(event => {
      const eventDate = event.start.dateTime ? parseISO(event.start.dateTime) : parseISO(event.start.date!);
      return isSameDay(eventDate, day);
    });
  };

  const getEventsForHour = (day: Date, hour: number) => {
    return events.filter(event => {
      if (!event.start.dateTime) return false;
      const eventStart = parseISO(event.start.dateTime);
      return isSameDay(eventStart, day) && eventStart.getHours() === hour;
    });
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
          className="max-w-md space-y-8"
        >
          <div className="space-y-2">
            <div className="flex justify-center mb-6">
              <div className="p-4 bg-[#212529] rounded-2xl">
                <Calendar className="w-12 h-12 text-white" />
              </div>
            </div>
            <h1 className="text-4xl font-sans font-bold tracking-tight text-[#212529]">
              Ctrl + ADHD
            </h1>
            <p className="text-[#212529]/60 font-sans">
              Take control of your schedule with AI. Simple, clear, and focused.
            </p>
          </div>
          <Button 
            onClick={handleConnect}
            className="w-full h-12 bg-[#212529] text-white hover:bg-[#212529]/90 rounded-xl font-sans font-semibold"
          >
            Connect Google Calendar
          </Button>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen bg-[#F8F9FA] text-[#212529] font-sans">
      {/* Header - Reload Button Deleted */}
      <header className="flex items-center justify-between px-6 py-4 sticky top-0 z-20">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-[#212529] rounded-lg">
            <Calendar className="w-5 h-5 text-white" />
          </div>
          <h1 className="text-xl font-bold tracking-tight">Ctrl + ADHD</h1>
        </div>
        <div className="flex items-center gap-4">
          <div className="flex items-center bg-[#212529]/5 p-1 rounded-xl">
            <Button 
              variant="ghost" 
              size="sm" 
              onClick={() => setViewMode('day')}
              className={`relative h-8 px-4 text-[10px] font-bold uppercase tracking-wider transition-colors z-10 ${
                viewMode === 'day' ? 'text-white' : 'text-[#212529]/40 hover:text-[#212529]'
              }`}
            >
              {viewMode === 'day' && (
                <motion.div
                  layoutId="active-pill"
                  className="absolute inset-0 bg-[#212529] rounded-lg shadow-sm -z-10"
                  transition={{ type: "spring", bounce: 0.2, duration: 0.6 }}
                />
              )}
              Day
            </Button>
            <Button 
              variant="ghost" 
              size="sm" 
              onClick={() => setViewMode('week')}
              className={`relative h-8 px-4 text-[10px] font-bold uppercase tracking-wider transition-colors z-10 ${
                viewMode === 'week' ? 'text-white' : 'text-[#212529]/40 hover:text-[#212529]'
              }`}
            >
              {viewMode === 'week' && (
                <motion.div
                  layoutId="active-pill"
                  className="absolute inset-0 bg-[#212529] rounded-lg shadow-sm -z-10"
                  transition={{ type: "spring", bounce: 0.2, duration: 0.6 }}
                />
              )}
              Week
            </Button>
            <Button 
              variant="ghost" 
              size="sm" 
              onClick={() => setViewMode('month')}
              className={`relative h-8 px-4 text-[10px] font-bold uppercase tracking-wider transition-colors z-10 ${
                viewMode === 'month' ? 'text-white' : 'text-[#212529]/40 hover:text-[#212529]'
              }`}
            >
              {viewMode === 'month' && (
                <motion.div
                  layoutId="active-pill"
                  className="absolute inset-0 bg-[#212529] rounded-lg shadow-sm -z-10"
                  transition={{ type: "spring", bounce: 0.2, duration: 0.6 }}
                />
              )}
              Month
            </Button>
          </div>
          <div className="flex items-center gap-2 bg-[#212529]/5 p-1 rounded-xl">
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
          <Button variant="ghost" size="icon" onClick={handleLogout}>
            <LogOut className="w-4 h-4" />
          </Button>
        </div>
      </header>

      <main className="flex-1 overflow-hidden flex flex-col max-w-4xl mx-auto w-full p-4 gap-6">
        {/* Top: Calendar Grid */}
        <section className="flex-none flex flex-col border border-[#212529]/10 rounded-2xl bg-white overflow-hidden shadow-sm">
          <div className="overflow-auto max-h-[400px] relative" ref={dayScrollRef}>
            {/* Sticky Header inside scrollable area to align with scrollbar */}
            <div className={`sticky top-0 z-20 grid ${viewMode === 'day' ? 'grid-cols-[64px_1fr]' : 'grid-cols-[64px_1fr]'} border-b border-[#212529]/10 bg-[#F8F9FA]`}>
              {viewMode === 'month' ? (
                <div className="col-span-2 grid grid-cols-7">
                  {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => (
                    <div key={day} className="py-2 text-center text-[10px] font-bold uppercase tracking-widest text-[#212529]/40">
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
                        <span className="text-[8px] font-bold uppercase tracking-widest text-[#212529]/30">
                          {format(day, "EEE")}
                        </span>
                        <span className={`text-[10px] font-bold mx-auto w-5 h-5 flex items-center justify-center rounded-full ${
                          isToday(day) ? 'bg-[#212529] text-white' : 'text-[#212529]/60'
                        }`}>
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
              <div className="flex flex-col relative">
                {/* Current Time Indicator Line */}
                {isSameDay(currentDate, now) && (
                  <div 
                    className="absolute left-16 right-0 border-t-2 border-red-500 z-10 flex justify-start items-center pointer-events-none"
                    style={{ top: `${(now.getHours() * 60) + now.getMinutes()}px` }}
                  >
                    <span className="bg-red-500 text-white text-[8px] font-bold px-1.5 py-0.5 rounded-r shadow-sm">
                      {format(now, "h:mm a")}
                    </span>
                  </div>
                )}
                {hours.map((hour, i) => {
                  const hourEvents = getEventsForHour(currentDate, hour.getHours());
                  return (
                    <div key={i} className="flex border-b border-[#212529]/5 min-h-[60px] group">
                      <div className="w-16 flex-none flex items-center justify-center border-r border-[#212529]/5">
                        <span className="text-[10px] font-mono text-[#212529]/40">
                          {format(hour, "h a")}
                        </span>
                      </div>
                      <div className="flex-1 p-2 space-y-1 relative">
                        {hourEvents.map(event => (
                          <div 
                            key={event.id}
                            className="text-[9px] p-1.5 bg-[#212529]/5 rounded border-l-2 border-[#212529] font-medium"
                          >
                            <div className="truncate">{event.summary}</div>
                            {event.start.dateTime && (
                              <div className="text-[8px] opacity-60 mt-0.5">
                                {format(parseISO(event.start.dateTime), "h:mm a")}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : viewMode === 'week' ? (
              <div className="flex flex-col relative">
                {/* Current Time Indicator Line for Week View */}
                {calendarDays.some(day => isSameDay(day, now)) && (
                  <div 
                    className="absolute left-16 right-0 border-t-2 border-red-500 z-10 flex justify-start items-center pointer-events-none"
                    style={{ top: `${(now.getHours() * 60) + now.getMinutes()}px` }}
                  >
                    <span className="bg-red-500 text-white text-[8px] font-bold px-1.5 py-0.5 rounded-r shadow-sm">
                      {format(now, "h:mm a")}
                    </span>
                  </div>
                )}
                {hours.map((hour, i) => {
                  return (
                    <div key={i} className="flex border-b border-[#212529]/5 min-h-[60px] group">
                      <div className="w-16 flex-none flex items-center justify-center border-r border-[#212529]/5 bg-[#F8F9FA]/30">
                        <span className="text-[10px] font-mono text-[#212529]/40">
                          {format(hour, "h a")}
                        </span>
                      </div>
                      <div className="flex-1 grid grid-cols-7">
                        {calendarDays.map((day, j) => {
                          const hourEvents = getEventsForHour(day, hour.getHours());
                          return (
                            <div 
                              key={j} 
                              className={`p-1 border-r border-[#212529]/5 relative ${isToday(day) ? 'bg-blue-50/20' : ''}`}
                            >
                              {hourEvents.map(event => (
                                <div 
                                  key={event.id}
                                  className="text-[8px] p-1 bg-[#212529]/5 rounded border-l-2 border-[#212529] font-medium truncate"
                                  title={event.summary}
                                >
                                  {event.summary}
                                </div>
                              ))}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-7 h-full">
                {calendarDays.map((day, i) => {
                  const dayEvents = getEventsForDay(day);
                  const isCurrentMonth = isSameMonth(day, currentDate);
                  
                  return (
                    <div 
                      key={day.toString()} 
                      className={`p-2 border-r border-b border-[#212529]/5 transition-colors ${
                        viewMode === 'month' ? 'min-h-[70px]' : 'min-h-[150px]'
                      } ${
                        viewMode === 'month' && !isCurrentMonth ? 'bg-[#F8F9FA]/50 opacity-30' : 'bg-white'
                      } ${isToday(day) ? 'bg-blue-50/30' : ''}`}
                    >
                      <div className="flex justify-between items-start mb-1">
                        <span className={`text-[10px] font-bold ${
                          isToday(day) ? 'bg-[#212529] text-white w-5 h-5 flex items-center justify-center rounded-full' : 'text-[#212529]/60'
                        }`}>
                          {format(day, "d")}
                        </span>
                      </div>
                      <div className="space-y-1">
                        {dayEvents.map(event => (
                          <div 
                            key={event.id}
                            className="text-[9px] p-1.5 bg-[#212529]/5 rounded border-l-2 border-[#212529] font-medium"
                            title={event.summary}
                          >
                            <div className="truncate">{event.summary}</div>
                            {viewMode !== 'month' && event.start.dateTime && (
                              <div className="text-[8px] opacity-60 mt-0.5">
                                {format(parseISO(event.start.dateTime), "h:mm a")}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Simplistic AI Assistant */}
        <section className="flex-1 flex flex-col gap-4 overflow-hidden">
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
            <div className="space-y-6 pb-4">
              <AnimatePresence initial={false}>
                {/* Group messages by pairs (User + AI) - Reverse Chronological Order */}
                {Array.from({ length: Math.ceil(messages.length / 2) }, (_, i) => {
                  const pairIndex = messages.length - 1 - (i * 2);
                  const aiMsg = messages[pairIndex];
                  const userMsg = messages[pairIndex - 1];

                  return (
                    <motion.div
                      key={i}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="flex flex-col gap-4 border-b border-[#212529]/5 pb-6 last:border-0"
                    >
                      {userMsg && (
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-bold uppercase tracking-widest text-[#212529]/30">
                              You
                            </span>
                          </div>
                          <p className="text-sm text-[#212529]/60 leading-relaxed whitespace-pre-wrap">
                            {userMsg.parts[0].text}
                          </p>
                        </div>
                      )}
                      {aiMsg && (
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-bold uppercase tracking-widest text-[#212529]/30">
                              Assistant
                            </span>
                          </div>
                          <p className={`text-sm leading-relaxed whitespace-pre-wrap ${
                            aiMsg.parts[0].text === "Failed to respond." ? "text-red-400/60 italic" : "text-[#212529]/60"
                          }`}>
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
