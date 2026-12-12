// Feeds: cached external data the wall serves to clients (PLAN.md 3).
// One poller per feed. The server is the only caller of third-party APIs;
// a failing upstream never blocks a user request — the last good payload
// stays served.

import cron from 'node-cron';
import type { Db } from './db.ts';
import { getEmitter } from './live.ts';
import { newId } from './db.ts';

const BINGYAN_BASE = 'https://open-api.bingyan.net';

interface BingyanPost {
  id: string;
  title: string;
  content: string;
  publisher: { nickname?: string } | null;
  like_count?: number;
  comment_count?: number;
  publish_time?: string;
  media?: Array<{ type: string; url: string }>;
}

interface WeatherPayload {
  temperature: string;
  sky: string;
  wind: string;
}

interface BingyanScheduleLesson {
  course: string;
  start_period: number;
  end_period: number;
  start_time?: string;
  end_time?: string;
  teacher?: string;
  location?: string;
}

interface BingyanScheduleEvent {
  title: string;
  start_period: number;
  end_period: number;
  start_time?: string;
  end_time?: string;
  location?: string;
}

interface BingyanScheduleDay {
  date: string;
  weekday: number;
  in_term: boolean;
  term_id?: string;
  week?: number;
  period_table: string;
  lessons: BingyanScheduleLesson[];
  events: BingyanScheduleEvent[];
}

/** One lesson line for the timetable widget: HH:MM|course|room. */
export interface ScheduleLesson {
  time: string;
  endTime: string;
  course: string;
  room: string;
}

export class Feeds {
  private db: Db;
  private timers: Array<ReturnType<typeof cron.schedule>> = [];

  constructor(db: Db) {
    this.db = db;
  }

  start(): void {
    // News every 60 s, weather every 15 min (PLAN.md 3).
    this.timers.push(cron.schedule('* * * * *', () => void this.pollNews()));
    this.timers.push(cron.schedule('*/15 * * * *', () => void this.pollWeather()));
    // Expiry sweep: mark and drop dead cards, then tell the rooms so
    // viewers see them disappear together (PLAN 6.4 card:expired).
    this.timers.push(cron.schedule('* * * * *', () => {
      const ids = this.db.sweepExpired(new Date().toISOString());
      if (ids.length > 0) {
        try { getEmitter().cardsExpired(ids); } catch { /* live not started */ }
      }
    }));
    // First poll right away so the wall is not empty on boot.
    void this.pollNews();
    void this.pollWeather();
  }

  /** For the health endpoint and the client banner: is a campus-news key set? */
  get newsKeySet(): boolean {
    return Boolean(process.env.BINGYAN_API_KEY);
  }

  stop(): void {
    for (const t of this.timers) t.stop();
    this.timers = [];
  }

  cached(source: string): { payload: unknown; fetchedAt: string } | undefined {
    return this.db.feedGet(source);
  }

  /* ----- Bingyan campus news (hot posts) ----- */

  private async pollNews(): Promise<void> {
    const key = process.env.BINGYAN_API_KEY ?? process.env.BINGYAN_API_KEY_PUBLIC_READ;
    if (!key) return; // graceful: the wall runs without a key (PLAN.md 2)

    try {
      const res = await fetch(`${BINGYAN_BASE}/v1/hot/posts?page=1&page_size=10`, {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 429 || res.status === 503) {
        const retry = Number(res.headers.get('retry-after') ?? 60);
        this.log(`bingyan ${res.status}, backing off ${retry}s`);
        setTimeout(() => void this.pollNews(), Math.min(retry, 300) * 1000);
        return;
      }
      if (!res.ok) {
        this.log(`bingyan unexpected status ${res.status}`);
        return;
      }
      const body = (await res.json()) as { posts?: BingyanPost[]; items?: BingyanPost[] } | BingyanPost[];
      const posts = Array.isArray(body) ? body : (body.posts ?? body.items ?? []);
      const payload = posts.map((p) => ({
        id: p.id,
        title: p.title,
        body: p.content,
        source: p.publisher?.nickname ?? 'Bingyan',
        likes: String(p.like_count ?? 0),
        comments: String(p.comment_count ?? 0),
        time: relativeTime(p.publish_time),
        publishedAt: p.publish_time ?? null,
      }));
      const previous = this.db.feedGet('bingyan.news');
      this.db.feedSet('bingyan.news', payload);
      if (previous && JSON.stringify(previous.payload) !== JSON.stringify(payload)) {
        this.emitFeed('bingyan.news', payload);
      }
    } catch (e) {
      this.log(`bingyan poll failed: ${(e as Error).message}`);
    }
  }

  /* ----- Bingyan schedule (the timetable widget's source) ----- */

  /** Rate window for the per-minute upstream limit (60/min for schedule). */
  private schedMin = { windowStart: 0, count: 0 };

  /**
   * Today's lessons for one viewer, cached per user in the feeds table.
   * The server's key is the demo caller (PLAN.md scope schedule:self:read
   * resolves to the key's own account). A missing key, upstream trouble
   * or a fourth-minute call degrade to the last good cache — and when
   * there is none, to an empty day, so the widget always has an answer.
   */
  async scheduleFor(userId: string, periodTable?: string): Promise<{
    ok: boolean;
    date: string;
    weekday?: number;
    week?: number;
    inTerm: boolean;
    lessons: ScheduleLesson[];
    fetchedAt?: string;
    cached?: boolean;
  }> {
    const date = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
    const cacheKey = `schedule:${userId}`;
    const cached = this.db.feedGet(cacheKey);
    if (cached?.payload && (cached.payload as { date?: string }).date === date) {
      return { ok: true, ...(cached.payload as Record<string, unknown>), fetchedAt: cached.fetchedAt, cached: true } as {
        ok: true; date: string; weekday?: number; week?: number; inTerm: boolean;
        lessons: ScheduleLesson[]; fetchedAt: string; cached: boolean;
      };
    }

    const token = process.env.BINGYAN_API_KEY;
    if (!token) {
      // Demo mode: no key. Cache the empty day so repeated calls read as
      // cached and the widget keeps its shape until a key appears. The
      // mode tells the client to leave demo placeholder rows alone.
      const payload = { date, inTerm: false, lessons: [] as ScheduleLesson[], mode: 'demo' as const };
      this.db.feedSet(cacheKey, payload);
      return { ok: true, ...payload };
    }

    // Client-side bucket: 60/min upstream, shared by every viewer.
    const now = Date.now();
    if (now - this.schedMin.windowStart >= 60_000) {
      this.schedMin = { windowStart: now, count: 0 };
    }
    this.schedMin.count += 1;
    if (this.schedMin.count > 55) {
      this.log('schedule local rate window full, serving cache');
      return this.scheduleFallback(cacheKey, date);
    }

    try {
      const params = new URLSearchParams({ from: date, to: date });
      if (periodTable) params.set('period_table', periodTable);
      const res = await fetch(`${BINGYAN_BASE}/v1/schedule/days?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 429 || res.status === 503) {
        const retry = Number(res.headers.get('retry-after') ?? 60);
        this.log(`schedule ${res.status}, backing off ${Math.min(retry, 300)}s`);
        return this.scheduleFallback(cacheKey, date);
      }
      if (!res.ok) {
        this.log(`schedule unexpected status ${res.status}`);
        return this.scheduleFallback(cacheKey, date);
      }
      const body = (await res.json()) as { days?: BingyanScheduleDay[] };
      const day = body.days?.[0];
      const payload = {
        date,
        weekday: day?.weekday,
        week: day?.week,
        inTerm: Boolean(day?.in_term) && (day?.lessons?.length ?? 0) > 0,
        lessons: (day?.lessons ?? []).map(scheduleLesson),
      };
      const previous = this.db.feedGet(cacheKey);
      this.db.feedSet(cacheKey, payload);
      // The timetable is private: it goes to its owner only.
      if (previous && JSON.stringify(previous.payload) !== JSON.stringify(payload)) {
        this.emitFeed(`schedule:${userId}`, payload);
      }
      return { ok: true, ...payload };
    } catch (e) {
      this.log(`schedule fetch failed: ${(e as Error).message}`);
      return this.scheduleFallback(cacheKey, date);
    }
  }

  /** The last good schedule for this user, shaped for the widget. */
  private scheduleFallback(cacheKey: string, date: string) {
    const cached = this.db.feedGet(cacheKey);
    if (cached) {
      const payload = cached.payload as { date?: string; lessons?: ScheduleLesson[] };
      return {
        ok: true, date,
        weekday: (payload as { weekday?: number }).weekday,
        week: (payload as { week?: number }).week,
        inTerm: payload.date === date && (payload.lessons?.length ?? 0) > 0,
        lessons: payload.date === date ? payload.lessons ?? [] : [],
        fetchedAt: cached.fetchedAt, cached: true,
      };
    }
    return { ok: true, date, inTerm: false, lessons: [] as ScheduleLesson[] };
  }

  /* ----- Weather: Open-Meteo, keyless ----- */

  private async pollWeather(): Promise<void> {
    try {
      const url =
        'https://api.open-meteo.com/v1/forecast?latitude=30.59&longitude=114.30' +
        '&current=temperature_2m,weather_code,wind_speed_10m';
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) return;
      const data = (await res.json()) as {
        current?: { temperature_2m?: number; weather_code?: number; wind_speed_10m?: number };
      };
      const c = data.current ?? {};
      const payload: WeatherPayload = {
        temperature: `${Math.round(c.temperature_2m ?? 0)}°`,
        sky: skyText(c.weather_code ?? 0),
        wind: `Wind ${Math.round(c.wind_speed_10m ?? 0)} km/h`,
      };
      const previous = this.db.feedGet('weather');
      this.db.feedSet('weather', payload);
      if (previous && JSON.stringify(previous.payload) !== JSON.stringify(payload)) {
        this.emitFeed('weather', payload);
      }
    } catch (e) {
      this.log(`weather poll failed: ${(e as Error).message}`);
    }
  }

  private emitFeed(source: string, payload: unknown): void {
    try {
      getEmitter().feedUpdated(source, payload);
    } catch {
      /* live not started (tests) — the cache is still updated */
    }
  }

  private log(message: string): void {
    console.log(`[feeds] ${message}`);
  }
}

/** One upstream lesson becomes the widget's "time|course|room" shape. */
function scheduleLesson(l: BingyanScheduleLesson): ScheduleLesson {
  return {
    time: l.start_time ?? `p${l.start_period}`,
    endTime: l.end_time ?? '',
    course: l.course,
    room: l.location ?? '',
  };
}

function relativeTime(iso: string | undefined): string {  if (!iso) return '';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

function skyText(code: number): string {
  if (code === 0) return 'Clear';
  if (code <= 3) return 'Cloudy';
  if (code <= 48) return 'Fog';
  if (code <= 67) return 'Rain';
  if (code <= 77) return 'Snow';
  return 'Rain';
}

/** Card ids are UUIDs; news upserts reuse the upstream id as the payload key. */
export const NEWS_SOURCE = 'bingyan.news';
export { newId };
