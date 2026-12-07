/**
 * The platform control (stats.html and funnel.html): every figure and chart of the page for all
 * platforms, for one, or for each side by side (Compare).
 *
 * One platform is a filter: StatsApp.utils.fetchJSON adds `platform` to every data request
 * (analytics/platforms.py reads it the same way in every view), so each card draws as it always
 * does, from that platform's events. Compare asks the same endpoints once per platform
 * (StatsApp.platforms.each) and each card draws a line, a bar or a figure per platform in the
 * platform's colour (analytics/platforms.py, PLATFORM_COLORS). The choice is remembered on this
 * device for every app and the app list ('respectlytics_platform'); an app without the chosen
 * platform shows all of them, and a link with ?platform= opens on the platform it names.
 */

window.StatsApp = window.StatsApp || {};

StatsApp.platforms = (() => {
    const KEY = 'respectlytics_platform';
    const OTHER = '#94a3b8';
    let colors = {};
    let offered = [];
    let choice = 'all';
    const listeners = [];

    // The requests a platform narrows: every read of the app's data, never the live poll, the
    // event names or the filter options, which are about the app as a whole
    const SCOPED = /\/api\/v1\/(events\/(summary|count|geo-summary|funnel)|analytics)\/|\/experiments\//;

    const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

    function color(name) { return colors[name] || OTHER; }
    function names() { return offered.slice(); }
    function compare() { return choice === 'compare' && offered.length > 1; }
    function one() { return offered.includes(choice) ? choice : null; }

    function withPlatform(url, name) {
        if (!name || /[?&]platform=/.test(url)) return url;
        return `${url}${url.includes('?') ? '&' : '?'}platform=${encodeURIComponent(name)}`;
    }

    /** `url` as the current choice asks it: narrowed to the one platform chosen, if any. */
    function scoped(url) {
        return one() && SCOPED.test(url) ? withPlatform(url, one()) : url;
    }

    /** {platform: answer} for `url` asked once per platform, in parallel; `fallback` where one fails. */
    async function each(url, fallback = null, options = {}) {
        // the stats pages' fetch where it is loaded (stats/utils.js), the browser's on the funnel page
        const get = (StatsApp.utils && StatsApp.utils.fetchJSON) || ((u, o) => fetch(u, o));
        const answers = await Promise.all(offered.map(name =>
            get(withPlatform(url, name), options)
                .then(r => (r.ok ? r.json() : fallback))
                .catch(() => fallback)));
        return Object.fromEntries(offered.map((name, i) => [name, answers[i]]));
    }

    function dot(name) {
        return `<span class="h-2 w-2 flex-none rounded-full" style="background:${color(name)}" aria-hidden="true"></span>`;
    }

    /** "● iOS 1,234 ● Android 567": a figure per platform, under the figure for all of them. */
    function figures(values, { className = 'mt-2 text-sm text-slate-300' } = {}) {
        return `<p class="platform-figures flex flex-wrap gap-x-4 gap-y-1 ${className}">${offered.map(name => `
            <span class="inline-flex items-center gap-1.5">${dot(name)}${esc(name)} <span class="font-semibold text-slate-100">${values[name] ?? '-'}</span></span>`).join('')}</p>`;
    }

    /** The platforms' names with their colours, for a chart's title. */
    function legend() {
        return `<span class="platform-legend ml-2 inline-flex flex-wrap items-center gap-x-3 font-normal text-slate-400">${offered.map(name =>
            `<span class="inline-flex items-center gap-1.5">${dot(name)}${esc(name)}</span>`).join('')}</span>`;
    }

    /**
     * One row of a list in Compare: the name, then a bar per platform with its figure.
     * @param {string} name - HTML, escaped by the caller
     * @param {Object} bars - {platform: {pct, value}}, value HTML; a platform with none is an empty track
     */
    function barRows(name, bars, { right = '' } = {}) {
        return `<li class="py-2.5 first:pt-0 last:pb-0">
            <div class="flex items-baseline justify-between gap-4"><span class="min-w-0 break-words text-sm text-slate-100">${name}</span>${right}</div>
            <div class="platform-bars mt-1.5">${offered.map(p => {
                const bar = bars[p] || { pct: 0, value: '<span class="text-slate-400">0</span>' };
                return `<span class="platform-bar-label">${dot(p)}<span class="truncate">${esc(p)}</span></span>
                    <span class="bar-track" aria-hidden="true"><span class="bar-fill" style="width:${Math.max(0, Math.min(100, bar.pct || 0)).toFixed(2)}%;background:${color(p)}"></span></span>
                    <span class="platform-bar-value">${bar.value}</span>`;
            }).join('')}</div>
        </li>`;
    }

    function pressed() {
        document.querySelectorAll('[data-platform-pills]').forEach(pills => {
            pills.querySelectorAll('button').forEach(b => {
                const on = b.dataset.platform === (compare() ? 'compare' : one() || 'all');
                b.setAttribute('aria-pressed', String(on));
            });
        });
        document.body.dataset.platform = compare() ? 'compare' : one() ? 'one' : 'all';
    }

    function set(next) {
        choice = next;
        try { localStorage.setItem(KEY, next); } catch (_) { /* private mode: this page only */ }
        pressed();
        listeners.forEach(fn => fn());
    }

    /** `platforms` the app has, in order; `colorMap` from the server. Call once, before the first load. */
    function init(platforms, colorMap) {
        offered = platforms || [];
        colors = colorMap || {};
        try { choice = localStorage.getItem(KEY) || 'all'; } catch (_) { choice = 'all'; }
        // A link that names a platform (?platform=iOS) opens on it, and it stays chosen
        const linked = new URLSearchParams(window.location.search).get('platform');
        if (linked) {
            const named = offered.find(name => name.toLowerCase() === linked.toLowerCase())
                || (['all', 'compare'].includes(linked) ? linked : null);
            if (named) {
                choice = named;
                try { localStorage.setItem(KEY, named); } catch (_) { /* private mode: this page only */ }
            }
        }
        document.querySelectorAll('[data-platform-pills]').forEach(pills => {
            pills.hidden = offered.length < 2;
            pills.addEventListener('click', (e) => {
                const button = e.target.closest('button[data-platform]');
                if (button) set(button.dataset.platform);
            });
        });
        pressed();
    }

    /** `fn` runs after every change of the choice: the page reloads what it shows. */
    function onChange(fn) { listeners.push(fn); }

    return { init, onChange, names, compare, one, color, scoped, withPlatform, each, dot, figures, legend, barRows };
})();
