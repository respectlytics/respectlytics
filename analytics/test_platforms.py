"""The platform a dashboard asks for (analytics/platforms.py): every view that reads an app's data
answers for one platform exactly as it would for an app that only ever had that platform's
events, and a platform's answer is never served from the cache for another or for all of them.

The oracle is a twin app holding a copy of the iOS events alone (same sessions, same times,
same countries): `?platform=iOS` on the app with both platforms must give the twin's answer,
figure for figure. A data view that is about the app as a whole (its event names, its filter
options, its live feed, deleting and exporting) is listed in WHOLE_APP with the reason, and a new
data view in neither list fails here (analytics/data_views.py finds them).
"""

import json
from datetime import timedelta
from unittest import skipIf

from django.conf import settings
from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from analytics.data_views import data_views
from analytics.models import App, Event
from analytics.platforms import PlatformScope, platform_order, platform_scope

COMMUNITY = getattr(settings, "RESPECTLYTICS_EDITION", None) == "community"
STEPS = "app_opened,paywall_viewed,purchase_success"
GOAL = "conversion_events=purchase_success"

# view: the request it is asked, with the range the test's events fall in added
SCOPED = {
    "EventSummaryView": "/api/v1/events/summary/",
    "EventCountView": "/api/v1/events/count/",
    "GeoSummaryView": "/api/v1/events/geo-summary/",
    "FunnelAnalysisView": f"/api/v1/events/funnel/?steps={STEPS}&window_minutes=60",
    "DAUView": "/api/v1/analytics/dau/",
    "ConversionSummaryView": f"/api/v1/analytics/conversions/?{GOAL}",
    "TimeToConversionView": f"/api/v1/analytics/time-to-conversion/?{GOAL}",
    "StepTimingView": f"/api/v1/analytics/step-timing/?steps={STEPS}",
    "ConversionPathsView": f"/api/v1/analytics/conversion-paths/?{GOAL}",
    "DropOffView": f"/api/v1/analytics/drop-off/?{GOAL}",
    "EventCorrelationView": f"/api/v1/analytics/event-correlation/?{GOAL}",
    "GlobeStatsView": "/api/v1/analytics/globe-stats/",
    "SegmentComparisonView": (
        f"/api/v1/analytics/segments/?{GOAL}&segment_by=country&granularity=day"
    ),
}

WHOLE_APP = {
    "EventTypesView": "the names the app has sent, which every platform's view chooses from",
    "FilterOptionsView": "the countries and platforms there are to choose from",
    "RecentActivityView": "the live feed of what arrives, from every platform",
    "ExportEventsView": "a download of the raw events, with its own platform filter",
    "DeleteEventsView": "deleting events, never a figure",
    "DeleteEventsPreviewView": "what a deletion would remove, never a figure",
    "DeletionHistoryView": "the deletions made, never a figure",
}

# keys that say when or how an answer was made, or which app it is for, rather than what it is
VOLATILE = {
    "generated_at",
    "cached",
    "cache_hit",
    "query_time_ms",
    "computed_at",
    "app",
    "app_id",
    "app_name",
    "platform",
    "filters",
    "filters_applied",
    "freshness",
    "as_of",
}


def strip(value):
    if isinstance(value, dict):
        return {k: strip(v) for k, v in value.items() if k not in VOLATILE}
    if isinstance(value, list):
        return [strip(v) for v in value]
    return value


class EveryDataViewIsListedTest(APITestCase):
    def test_every_data_view_is_scoped_or_says_why_not(self):
        views = data_views()
        self.assertEqual(views - set(SCOPED) - set(WHOLE_APP), set(), "a data view in neither list")
        self.assertEqual(
            (set(SCOPED) | set(WHOLE_APP)) - views, set(), "a listed view that is gone"
        )


class TwinApps(APITestCase):
    """An app with iOS and Android events, and its twin with a copy of the iOS ones alone."""

    @classmethod
    def setUpTestData(cls):
        cls.user = User.objects.create_user(username="owner", password="pw")
        cls.app = App.objects.create(name="Both", user=cls.user)
        cls.twin = App.objects.create(name="Only iOS", user=cls.user)
        start = (timezone.now() - timedelta(days=2)).replace(minute=0, second=0, microsecond=0)
        both, ios = [], []
        for n in range(60):
            platform = "iOS" if n % 5 < 3 else "Android"
            country = ["SE", "US", "DE"][n % 3]
            begun = start + timedelta(minutes=37 * n)
            names = ["app_opened", "sound_played"]
            if n % 2 == 0:
                names.append("paywall_viewed")
            if n % 4 == 0 or (platform == "Android" and n % 3 == 0):
                names.append("purchase_success")
            for i, name in enumerate(names):
                fields = dict(
                    properties={"paywall": "trial" if n % 3 else "classic"},
                    event_name=name,
                    timestamp=begun + timedelta(minutes=3 * i),
                    country=country,
                    platform=platform,
                    session_id=f"s{n}",
                )
                both.append(Event(app=cls.app, **fields))
                if platform == "iOS":
                    ios.append(Event(app=cls.twin, **fields))
        Event.objects.bulk_create(both)
        Event.objects.bulk_create(ios)
        cls.range = (
            f"from={(start - timedelta(days=1)).date().isoformat()}"
            f"&to={timezone.now().date().isoformat()}&tz=UTC"
        )

    def setUp(self):
        cache.clear()
        self.client.force_login(self.user)

    def get(self, app, url, platform=None):
        self.client.credentials(HTTP_X_APP_KEY=str(app.id))
        url = f"{url}{'&' if '?' in url else '?'}{self.range}&app_key={app.id}"
        if platform:
            url += f"&platform={platform}"
        response = self.client.get(url)
        self.assertEqual(response.status_code, 200, f"{url}: {response.content[:300]}")
        return strip(json.loads(response.content))


class OnePlatformIsAnAppWithOnlyItTest(TwinApps):
    def test_each_view_answers_for_ios_as_the_twin_with_only_ios_does(self):
        for view, url in SCOPED.items():
            with self.subTest(view=view):
                self.assertEqual(self.get(self.app, url, "iOS"), self.get(self.twin, url), view)

    def test_the_name_is_read_as_intake_writes_it(self):
        url = SCOPED["EventSummaryView"]
        self.assertEqual(self.get(self.app, url, "ios"), self.get(self.app, url, "iOS"))

    @override_settings(
        CACHES={"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
    )
    def test_one_platforms_answer_is_never_served_for_another_or_for_all(self):
        cache.clear()
        for view, url in SCOPED.items():
            with self.subTest(view=view):
                ios = self.get(self.app, url, "iOS")
                android = self.get(self.app, url, "Android")
                every = self.get(self.app, url)
                self.assertNotEqual(ios, android, view)
                self.assertNotEqual(ios, every, view)
                self.assertEqual(self.get(self.app, url, "iOS"), ios, view)  # and served again


@skipIf(COMMUNITY, "respectlytics.com's A/B tests")
class AnABTestsResultsForOnePlatformTest(TwinApps):
    """The A/B tests tab (properties/analysis.py) reads the same way: its results for iOS are the
    twin's."""

    def test_the_results_for_ios_are_the_twins(self):
        from properties import analysis
        from properties.models import Experiment, Property

        started = timezone.now() - timedelta(days=5)

        def experiment(app):
            prop = Property.objects.create(
                app=app, name="paywall", kind=Property.CHOICE, values=["classic", "trial"]
            )
            return Experiment.objects.create(
                app=app,
                name="Trial",
                prop=prop,
                control="classic",
                goal_events=["purchase_success"],
                started_at=started,
            )

        now = timezone.now()
        mine, twins = experiment(self.app), experiment(self.twin)
        self.assertEqual(analysis.results(mine, now, ("iOS",)), analysis.results(twins, now))
        self.assertNotEqual(analysis.results(mine, now, ("iOS",)), analysis.results(mine, now))


class ScopeTest(APITestCase):
    def test_the_scope_reads_a_comma_list_as_sent_and_as_intake_names_it(self):
        class Request:
            GET = {"platform": "ios, Android,,"}

        self.assertEqual(platform_scope(Request()).names, ("Android", "iOS", "ios"))
        self.assertEqual(PlatformScope().key(), None)

    def test_platforms_are_listed_ios_and_android_first_and_other_last(self):
        self.assertEqual(
            platform_order(["other", "Web", "Android", "Linux", "iOS", None]),
            ["iOS", "Android", "Web", "Linux", "other"],
        )
