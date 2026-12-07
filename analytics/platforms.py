"""The platforms a dashboard or API read is about: every data view takes `platform` (one name or
several, comma separated, as sent or as intake names them, so "ios" finds "iOS"), and reads only
those platforms' events and session slices.

One reading of the parameter for every view, so a figure for iOS on one tab is the figure for
iOS on every other, and one cache-key part, so an answer for one platform is never served for
another (analytics/test_platforms.py asks every data view both ways).
"""

from dataclasses import dataclass

from .intake import platform_name


@dataclass(frozen=True)
class PlatformScope:
    """The platforms asked for; none means all of them."""

    names: tuple[str, ...] = ()

    def events(self, events):
        """`events` (a queryset of Event or SessionSlice) limited to the platforms asked for."""
        return events.filter(platform__in=self.names) if self.names else events

    def app_events(self, app):
        from .models import Event

        return self.events(Event.objects.filter(app=app))

    def slices(self, app, start=None, end=None):
        from .base_events import slices_in

        return self.events(slices_in(app, start, end))

    def key(self) -> str | None:
        """The cache-key part (get_cache_key_with_timezone drops None): one per set of names."""
        return ",".join(self.names) if self.names else None

    def as_param(self) -> dict:
        return {"platform": ",".join(self.names)} if self.names else {}


def scope_of(raw) -> PlatformScope:
    """The platforms a `platform` value names: one or several, comma separated, each as sent and
    as intake names it."""
    asked = [p.strip() for p in str(raw or "").split(",") if p.strip()][:20]
    if not asked:
        return PlatformScope()
    return PlatformScope(tuple(sorted(set(asked) | {platform_name(p) for p in asked} - {None})))


def platform_scope(request) -> PlatformScope:
    """The platforms `request` asks for, by its `platform` query parameter."""
    raw = request.query_params.get("platform") if hasattr(request, "query_params") else None
    if raw is None:
        raw = request.GET.get("platform")
    return scope_of(raw)


# Each platform's colour wherever a dashboard draws platforms side by side (the stats page's
# Compare, Segments by platform, the app list's lines), as Tailwind's 400 tones: iOS blue and
# Android orange, far apart for every kind of colour vision, and none of them emerald or rose,
# which mean converting and lost there.
PLATFORM_COLORS = {
    "iOS": "#60a5fa",  # blue
    "Android": "#fb923c",  # orange
    "Web": "#2dd4bf",  # teal
    "macOS": "#a78bfa",  # violet
    "watchOS": "#f472b6",  # pink
    "tvOS": "#a3e635",  # lime
    "visionOS": "#e879f9",  # fuchsia
    "Windows": "#38bdf8",  # sky
    "Linux": "#facc15",  # yellow
}
OTHER_COLOR = "#94a3b8"  # slate: "other", and anything else


def platform_color(name) -> str:
    return PLATFORM_COLORS.get(name, OTHER_COLOR)


def platform_order(names) -> list[str]:
    """`names` in the order every control and legend lists them: iOS, Android, the rest by
    name, "other" last."""
    known = list(PLATFORM_COLORS)
    return sorted(
        (n for n in names if n),
        key=lambda n: (known.index(n) if n in known else len(known) + (n == "other"), n),
    )


def platform_context(app) -> dict:
    """What a stats page's platform control needs: the platforms the app's events carry, in
    order, and their colours (stats/platforms.js), found by index probes (filter_values.py)."""
    from .filter_values import countries_and_platforms

    _, found = countries_and_platforms(app.pk)
    names = platform_order(found)
    return {"platforms": names, "platform_colors": {name: platform_color(name) for name in names}}
