# Edinburgh Council Meetings

An unofficial, non-commercial site for watching and searching City of Edinburgh Council meetings. Every speech has its own link.

- `build.py` reads new meetings from the official webcast library into `data/`, then writes plain pages into `site/`.
- `static/` holds the page, its script and its styles. There are no libraries, accounts or trackers.
- Video plays from the official webcast and is never copied. A small still is kept for each meeting.
- `.github/workflows/update.yml` does this daily and publishes to GitHub Pages.

To try it locally, with Python 3 and ffmpeg:

    python3 build.py --new 5
    python3 -m http.server 8790 -d site
