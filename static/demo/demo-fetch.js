/**
 * The demo's answers (demo/): every call the stats and funnel pages make, to the API and to the
 * event groups, is answered from static/demo/demo_data.json, so the demo runs the dashboard's
 * own pages with no account and no request to the server for data.
 */

(function() {
    'use strict';
    
    // Store the original fetch function
    const originalFetch = window.fetch;
    
    // Demo data will be loaded and stored here
    let DEMO_DATA = null;
    
    /**
     * Load demo data from JSON file
     */
    async function loadDemoData() {
        if (DEMO_DATA) return DEMO_DATA;
        
        try {
            const response = await originalFetch('/static/demo/demo_data.json');
            DEMO_DATA = await response.json();
            return DEMO_DATA;
        } catch (error) {
            console.error('[Demo] Failed to load demo data:', error);
            return null;
        }
    }
    
    /**
     * Create a mock Response object
     */
    function mockResponse(data, status = 200) {
        return new Response(JSON.stringify(data), {
            status: status,
            headers: { 'Content-Type': 'application/json' }
        });
    }
    
    /**
     * Generate dynamic date labels based on current date
     */
    function generateDateLabels(count, granularity = 'day') {
        const labels = [];
        const today = new Date();
        
        for (let i = count - 1; i >= 0; i--) {
            const date = new Date(today);
            if (granularity === 'day') {
                date.setDate(date.getDate() - i);
                labels.push(date.toISOString().split('T')[0]);
            } else if (granularity === 'week') {
                date.setDate(date.getDate() - (i * 7));
                const week = getWeekNumber(date);
                labels.push(`${date.getFullYear()}-W${String(week).padStart(2, '0')}`);
            } else if (granularity === 'month') {
                date.setMonth(date.getMonth() - i);
                labels.push(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`);
            }
        }
        return labels;
    }
    
    function getWeekNumber(date) {
        const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
        const dayNum = d.getUTCDay() || 7;
        d.setUTCDate(d.getUTCDate() + 4 - dayNum);
        const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
        return Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
    }
    
    /**
     * Add dynamic dates to events_by_day data
     */
    function addDatesToEventsByDay(data) {
        const dates = generateDateLabels(data.length, 'day');
        return data.map((item, i) => ({
            ...item,
            date: dates[i]
        }));
    }
    
    /**
     * Add dynamic period labels to DAU data
     */
    function addPeriodsToDAU(data, granularity) {
        const periods = generateDateLabels(data.length, granularity);
        return data.map((item, i) => ({
            ...item,
            period: periods[i]
        }));
    }
    
    /**
     * Parse URL parameters
     */
    function parseParams(url) {
        try {
            const urlObj = new URL(url, window.location.origin);
            return Object.fromEntries(urlObj.searchParams.entries());
        } catch (e) {
            return {};
        }
    }
    
    /**
     * A segments answer as the API gives it: the sample's days (oldest first, sessions and
     * conversions) summed into the granularity asked for, each dated and with its rate, the
     * newest first (conversion/views.py _segments_from).
     */
    function withPeriods(answer, granularity) {
        const size = { week: 7, month: 30 }[granularity] || 1;
        const segments = answer.segments.map(segment => {
            if (!segment.periods) return segment;
            const days = segment.periods;
            const groups = [];
            for (let end = days.length; end > 0; end -= size) {
                const chunk = days.slice(Math.max(0, end - size), end);
                const sessions = chunk.reduce((n, d) => n + d.active_sessions, 0);
                const conversions = chunk.reduce((n, d) => n + d.conversions, 0);
                groups.unshift({ active_sessions: sessions, conversions });
            }
            const dates = generateDateLabels(groups.length, granularity);
            const periods = groups.map((g, i) => ({
                period: dates[i],
                ...g,
                conversion_rate: g.active_sessions ? g.conversions / g.active_sessions : 0
            })).reverse();
            return { ...segment, periods };
        });
        return { ...answer, granularity, segments };
    }

    /** The segments the Segments tab asks for, by its segment_by. */
    function getSegmentData(segmentBy) {
        switch (segmentBy) {
            case 'country':
                return DEMO_DATA.segments_country;
            case 'depth':
            case 'events_per_session':
                return DEMO_DATA.segments_events_per_session;
            case 'hour':
                return DEMO_DATA.segments_hour;
            default:
                // A declared property ("property:paywall")
                if (segmentBy.startsWith('property:')) {
                    return DEMO_DATA.segments_property[segmentBy.slice(9)] || DEMO_DATA.segments_platform;
                }
                return DEMO_DATA.segments_platform;
        }
    }

    /*
     * A platform's answer (?platform=, stats/platforms.js), made from the sample's answer for the
     * whole app: every count is split between iOS and Android so the two add up to the whole (iOS
     * takes its part, Android the rest), around the parts the sample's platform segments give;
     * each rate is worked out again from the split counts, and times sit a little apart, so the
     * single platform views and Compare read like an app on both stores.
     */
    const RATES = [
        ['conversion_rate', 'conversions', 'active_sessions'],
        ['conversion_rate', 'total_conversions', 'total_active_sessions'],
        ['overall_conversion_rate', 'total_conversions', 'total_sessions'],
        ['conversion_rate', 'conversions', 'sessions'],
        ['rate', 'conversions', 'sessions'],
        ['conversion_rate', 'converting_sessions', 'total_sessions'],
        ['baseline_conversion_rate', 'converting_sessions', 'total_sessions'],
        ['coverage_percent', 'sessions_with_conversions', 'total_sessions'],
        ['conversion_rate_with', 'converts_with', 'sessions_with_event'],
        ['conversion_rate_without', 'converts_without', 'sessions_without_event'],
    ];
    const CONVERTS = /^(conversions|total_conversions|converting_sessions|total_converting_sessions|converts_with|converts_without|sessions_with_conversions)$/;
    const NOT_COUNTS = new Set(['rank', 'limit', 'id', 'started_days_ago', 'ended_days_ago',
        'events_analyzed', 'unique_countries', 'total_segments', 'unique_paths_found', 'confidence']);
    const DURATION = /seconds|minutes/;
    const RATE_KEYS = new Set(RATES.map(r => r[0]).concat(['lift', 'lift_percent', 'percent', 'percentage']));

    /** -1 to 1, the same every time for the same text. */
    function jitter(text) {
        let h = 2166136261;
        for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
        return ((h >>> 0) % 2001) / 1000 - 1;
    }

    function decimals(n) {
        const text = String(n);
        return text.includes('.') ? text.split('.')[1].length : 0;
    }

    function rounded(n, like) {
        const f = 10 ** decimals(like);
        return Math.round(n * f) / f;
    }

    /** The name a row of an answer goes by: its event, country, step, segment or experiment. */
    function rowName(row) {
        return row.event_name || row.event || row.country || row.step || row.segment || row.name ||
            (row.from ? `${row.from}>${row.to}` : null);
    }

    /** What a number in an answer is: a count to split, a time, or a figure that stays. */
    function kind(key, value) {
        if (typeof value !== 'number' || RATE_KEYS.has(key) || NOT_COUNTS.has(key)) return 'stays';
        if (DURATION.test(key)) return 'time';
        return Number.isInteger(value) ? 'count' : 'stays';
    }

    /** iOS's part of every count in `value`; Android's is the whole less iOS's. */
    function iosPart(value, key, name, path, share) {
        if (Array.isArray(value)) {
            return value.map((item, i) => {
                const own = item && typeof item === 'object' ? rowName(item) : null;
                // an experiment's variants share its split, so its lift and verdict hold
                const itemName = own || (key === 'variants' ? name : `${name || key}#${i}`);
                return iosPart(item, key, itemName, `${path}.${i}`, share);
            });
        }
        if (value && typeof value === 'object') {
            const own = rowName(value) || name;
            return Object.fromEntries(Object.entries(value).map(([k, v]) =>
                [k, iosPart(v, k, own, `${path}.${k}`, share)]));
        }
        const what = kind(key, value);
        if (what === 'stays') return value;
        // a count of an event is that event's wherever it is told (events_by_name, groups, funnel)
        const label = name || (path.includes('.events_by_name.') ? key : path);
        if (what === 'time') return rounded(value * (0.96 + 0.03 * jitter(`${label}|t`)), value);
        // the app's own totals are the platform's as the sample's platform segments give them
        if (/sessions/.test(key) && value === share.allSessions) return share.iosSessions;
        if (CONVERTS.test(key) && value === share.allConversions) return share.iosConversions;
        const converts = CONVERTS.test(key) || /purchase/.test(label);
        const part = (converts ? share.conversions : share.sessions) + 0.07 * jitter(`${label}|${converts}`);
        return Math.round(value * Math.min(0.85, Math.max(0.3, part)));
    }

    /** Android's part: the whole less iOS's for every count, its own times. */
    function rest(whole, ios, key, path) {
        if (Array.isArray(whole)) return whole.map((item, i) => rest(item, ios[i], key, `${path}.${i}`));
        if (whole && typeof whole === 'object') {
            return Object.fromEntries(Object.entries(whole).map(([k, v]) => [k, rest(v, ios[k], k, `${path}.${k}`)]));
        }
        const what = kind(key, whole);
        if (what === 'stays') return ios;
        if (what === 'time') return rounded(whole * (1.05 + 0.03 * jitter(`${path}|a`)), whole);
        return whole - ios;
    }

    /** Rows scaled to add up to `target`, each kept within the whole's own row. */
    function matchSum(rows, wholeRows, field, target) {
        const total = rows.reduce((n, r) => n + r[field], 0);
        if (!total) return;
        rows.forEach((r, i) => { r[field] = Math.min(wholeRows[i][field], Math.round(r[field] * target / total)); });
        let diff = target - rows.reduce((n, r) => n + r[field], 0);
        for (let pass = 0; diff !== 0 && pass < rows.length * 4; pass++) {
            const i = pass % rows.length;
            const step = diff > 0 ? 1 : -1;
            const next = rows[i][field] + step;
            if (next >= 0 && next <= wholeRows[i][field]) { rows[i][field] = next; diff -= step; }
        }
    }

    const sum = (rows, field) => rows.reduce((n, r) => n + r[field], 0);

    /** iOS's totals made from its rows, where the whole's totals are its rows' sums. */
    function keepTotals(ios, whole) {
        if (ios.events_by_name && ios.events_by_day) {
            ios.total_events = Object.values(ios.events_by_name).reduce((n, v) => n + v, 0);
            matchSum(ios.events_by_day, whole.events_by_day, 'count', ios.total_events);
            (ios.event_groups || []).forEach(g => { g.total = sum(g.events, 'count'); });
        }
        if (ios.active_sessions && ios.summary && whole.summary.total_sessions === sum(whole.active_sessions, 'unique_sessions')) {
            matchSum(ios.active_sessions, whole.active_sessions, 'unique_sessions', ios.summary.total_sessions);
        }
        if (ios.segments) {
            ios.segments.forEach((seg, i) => {
                if (!seg.periods || !seg.summary) return;
                matchSum(seg.periods, whole.segments[i].periods, 'active_sessions', seg.summary.total_active_sessions);
                matchSum(seg.periods, whole.segments[i].periods, 'conversions', seg.summary.total_conversions);
            });
            const summaries = ios.segments.map(s => s.summary);
            const wholes = whole.segments.map(s => s.summary);
            if (whole.summary && whole.summary.total_sessions === sum(wholes, 'total_active_sessions')) {
                ios.summary.total_sessions = sum(summaries, 'total_active_sessions');
                ios.summary.total_conversions = sum(summaries, 'total_conversions');
            }
        }
        if (ios.funnel && ios.funnel.length) ios.total_sessions_analyzed = ios.funnel[0].count;
    }

    /** Each row's percentage of its list, from the platform's own counts. */
    function reshare(rows, wholeRows) {
        const isShare = r => r && typeof r === 'object' && 'count' in r && ('percent' in r || 'percentage' in r);
        if (!rows.length || !rows.every(isShare)) return;
        const total = sum(rows, 'count');
        const wholeTotal = sum(wholeRows, 'count');
        rows.forEach((r, i) => {
            const key = 'percent' in r ? 'percent' : 'percentage';
            const w = wholeRows[i];
            const scale = w.count ? w[key] / (w.count / wholeTotal) : 100;
            r[key] = total ? rounded(r.count / total * scale, w[key]) : 0;
        });
    }

    /** Rates, percentages and lifts worked out again from the platform's own counts. */
    function rework(out, whole) {
        if (!out || typeof out !== 'object') return;
        Object.keys(out).forEach(k => rework(out[k], whole[k]));
        reshare(Object.values(out), Object.values(whole));
        if (Array.isArray(out)) return;
        RATES.forEach(([rate, num, den]) => {
            if (!(rate in out && num in out && den in out) || !whole[num] || !whole[den] || typeof whole[rate] !== 'number') return;
            const scale = whole[rate] / (whole[num] / whole[den]);
            out[rate] = out[den] ? rounded(out[num] / out[den] * scale, whole[rate]) : 0;
        });
        if ('non_converting_sessions' in out && 'converting_sessions' in out) {
            out.non_converting_sessions = out.total_sessions - out.converting_sessions;
        }
        // each drop-off point's share of the sessions that did not convert
        if (Array.isArray(out.drop_off_points) && out.data_quality && whole.data_quality.non_converting_sessions) {
            const left = out.data_quality.non_converting_sessions;
            const wholeLeft = whole.data_quality.non_converting_sessions;
            out.drop_off_points.forEach((p, i) => {
                const w = whole.drop_off_points[i];
                if (typeof w.drop_off_rate !== 'number' || !w.sessions_dropped) return;
                const scale = w.drop_off_rate / (w.sessions_dropped / wholeLeft);
                p.drop_off_rate = left ? rounded(p.sessions_dropped / left * scale, w.drop_off_rate) : 0;
            });
        }
        // an experiment's lift over its control, and the verdict that quotes it
        if (Array.isArray(out.variants) && out.verdict) {
            const control = out.variants.find(v => v.control);
            out.variants.forEach((v, i) => {
                const was = whole.variants[i].lift;
                if (typeof was !== 'number' || !control || !control.conversions || !v.sessions) return;
                v.lift = rounded((v.conversions / v.sessions) / (control.conversions / control.sessions) - 1, was);
                out.verdict = { ...out.verdict, text: out.verdict.text.replace(`${(was * 100).toFixed(1)}%`, `${(v.lift * 100).toFixed(1)}%`) };
            });
        }
        if (typeof whole.lift_percent === 'number' && out.conversion_rate_without) {
            out.lift_percent = rounded((out.conversion_rate_with / out.conversion_rate_without - 1) * 100, whole.lift_percent);
        }
    }

    function forPlatform(whole, platform) {
        const segments = DEMO_DATA.segments_platform;
        // Segments by platform: the platform's own segment
        if (whole.segment_by === 'platform') {
            const own = whole.segments.filter(s => s.segment === platform);
            const t = own[0] ? own[0].summary : { total_active_sessions: 0, total_conversions: 0, conversion_rate: 0 };
            return { ...whole, segments: own, summary: { total_segments: own.length, total_sessions: t.total_active_sessions,
                total_conversions: t.total_conversions, overall_conversion_rate: t.conversion_rate } };
        }
        const ios = segments.segments.find(s => s.segment === 'iOS').summary;
        const share = {
            sessions: ios.total_active_sessions / segments.summary.total_sessions,
            conversions: ios.total_conversions / segments.summary.total_conversions,
            allSessions: segments.summary.total_sessions,
            iosSessions: ios.total_active_sessions,
            allConversions: segments.summary.total_conversions,
            iosConversions: ios.total_conversions,
        };
        const iosAnswer = iosPart(whole, '', null, '', share);
        keepTotals(iosAnswer, whole);
        const out = platform === 'iOS' ? iosAnswer : platform === 'Android' ? rest(whole, iosAnswer, '', '') : null;
        if (!out) return whole;
        rework(out, whole);
        // the share that takes every step is the platform's own funnel's
        if (out.funnel_summary && typeof whole.funnel_summary.completion_rate === 'number') {
            const steps = forPlatform(DEMO_DATA.funnel, platform).funnel;
            out.funnel_summary.completion_rate = rounded(steps[steps.length - 1].count / steps[0].count, whole.funnel_summary.completion_rate);
        }
        return out;
    }

    /** One answer per kind of call, from the sample data. */
    function answer(urlStr, params) {
        const granularity = params.granularity || 'day';

        if (urlStr.includes('/event-groups/')) {
            return DEMO_DATA.event_groups_state;
        }
        if (urlStr.includes('/insights/')) {
            // The Last week card: the sample's findings, for the week before today
            const today = new Date();
            const monday = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
            monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7) - 7);
            const sunday = new Date(monday);
            sunday.setUTCDate(monday.getUTCDate() + 6);
            const iso = (d) => d.toISOString().split('T')[0];
            return { ...DEMO_DATA.insights, week: { start: iso(monday), end: iso(sunday) } };
        }
        if (urlStr.includes('/properties/')) {
            return DEMO_DATA.properties;
        }
        if (urlStr.includes('/experiments/')) {
            // The sample tests, dated back from today as a live app's would be
            const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();
            const data = { ...DEMO_DATA.experiments };
            data.experiments = data.experiments.map(t => ({
                ...t,
                started_at: ago(t.started_days_ago),
                ended_at: t.ended_days_ago === null ? null : ago(t.ended_days_ago)
            }));
            return data;
        }
        if (urlStr.includes('/events/summary/')) {
            const data = { ...DEMO_DATA.summary };
            data.events_by_day = addDatesToEventsByDay(data.events_by_day);
            return data;
        }
        if (urlStr.includes('/events/event-types/')) {
            return DEMO_DATA.event_types;
        }
        if (urlStr.includes('/events/recent-activity/')) {
            // Recent, as a live app's would be
            const data = { ...DEMO_DATA.recent_activity };
            const now = new Date();
            data.server_time = now.toISOString();
            data.last_event_timestamp = new Date(now - 60000).toISOString();
            data.event_preview = data.event_preview.map((e, i) => ({
                ...e,
                timestamp: new Date(now - (i * 45000)).toISOString()
            }));
            return data;
        }
        if (urlStr.includes('/events/geo-summary/')) {
            return DEMO_DATA.geo_summary;
        }
        if (urlStr.includes('/events/count/')) {
            return { total_events: DEMO_DATA.summary.total_events, date_range: { from: null, to: null } };
        }
        if (urlStr.includes('/events/filter-options/')) {
            return {
                filters: {
                    countries: DEMO_DATA.geo_summary.countries.map(c => c.country),
                    platforms: ['ios', 'android'],
                    event_names: DEMO_DATA.event_types.event_types
                }
            };
        }
        if (urlStr.includes('/analytics/dau/')) {
            let dauData;
            if (granularity === 'week') {
                dauData = { ...DEMO_DATA.dau_weekly };
            } else if (granularity === 'month') {
                dauData = { ...DEMO_DATA.dau_monthly };
            } else {
                dauData = { ...DEMO_DATA.dau };
            }
            // The sample runs oldest to newest; the API answers newest first (conversion/views.py)
            dauData.active_sessions = addPeriodsToDAU(dauData.active_sessions, granularity).reverse();
            dauData.granularity = granularity;
            return dauData;
        }
        if (urlStr.includes('/analytics/globe-stats/')) {
            return DEMO_DATA.globe_stats;
        }
        if (urlStr.includes('/analytics/time-to-conversion/')) {
            return DEMO_DATA.time_to_conversion;
        }
        if (urlStr.includes('/analytics/conversion-paths/')) {
            return DEMO_DATA.conversion_paths;
        }
        if (urlStr.includes('/analytics/drop-off/')) {
            return DEMO_DATA.drop_off;
        }
        if (urlStr.includes('/analytics/event-correlation/')) {
            return DEMO_DATA.event_correlation;
        }
        if (urlStr.includes('/analytics/segments/')) {
            return withPeriods(getSegmentData(params.segment_by || 'platform'), granularity);
        }
        // The funnel page's sample funnel and its timing
        if (urlStr.includes('/events/funnel/')) {
            return DEMO_DATA.funnel;
        }
        if (urlStr.includes('/analytics/step-timing/')) {
            return DEMO_DATA.step_timing;
        }
        return null;
    }

    window.fetch = async function(url, options = {}) {
        const urlStr = typeof url === 'string' ? url : url.toString();
        if (!urlStr.includes('/api/v1/') && !urlStr.includes('/dashboard/api/') && !urlStr.includes('/event-groups/')) {
            return originalFetch(url, options);
        }
        if (!DEMO_DATA) await loadDemoData();
        if (!DEMO_DATA) return mockResponse({ error: 'Demo data not loaded' }, 500);
        const params = parseParams(urlStr);
        let data = answer(urlStr, params);
        if (data !== null && params.platform) {
            // the count is the platform's summary total, as the API's two agree
            data = urlStr.includes('/events/count/')
                ? { ...data, total_events: forPlatform(DEMO_DATA.summary, params.platform).total_events }
                : forPlatform(data, params.platform);
        }
        if (data === null) {
            console.warn('[Demo] No sample answer for', urlStr);
            return mockResponse({ error: 'Not in the demo' }, 404);
        }
        return mockResponse(data);
    };

    loadDemoData();
})();
