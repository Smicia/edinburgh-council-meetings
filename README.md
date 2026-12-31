<div align="center">
  <img src="static/mark.svg" alt="Edinburgh Council Meetings mark" width="88" height="88">
  <h1>Edinburgh Council Meetings</h1>
  <p><b>Watch and search City of Edinburgh Council meetings</b></p>
  <p><a href="https://smicia.github.io/edinburgh-council-meetings/">smicia.github.io/edinburgh-council-meetings</a> · Static site · Updated daily · No tracking</p>
</div>

<p align="center">
  <a href="https://smicia.github.io/edinburgh-council-meetings/">
    <img src="docs/home.png" alt="Edinburgh Council Meetings home page showing the latest Full Council meeting, debates, stills and speaker timings" width="760">
  </a>
</p>

A new way to keep up with decisions, debates and councillors at the City of Edinburgh Council.

## What the site covers

| Section                 | What is included                                                                                                                                                                                                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Meetings & debates**  | Full Council and the executive committees' meetings from the start of the current term (May 2022), plus other committees from January 2026. Video streams have playback speed controls, chaptered speaker lists, agendas, papers, minutes, planning links and shareable timestamps (`?t=`). |
| **Search**              | Instant search of topics, debates, committees, wards and councillors, alongside search inside any individual meeting.                                                                                                                                                                       |
| **Councillors & wards** | Dedicated page for each councillor showing leadership roles, committee memberships and speeches (alongside other elected office held, e.g. if they are also an MSP). Sits alongside a councillors page which is filterable by party or ward. |
| **Committees**          | A dedicated page for each committee listing its members and convener, alongside a list of viewable meetings on the site. |

<p align="center">
  <a href="https://smicia.github.io/edinburgh-council-meetings/councillors/">
    <img src="docs/councillors.png" alt="Councillors page showing search by area or name, party filters, and Edinburgh wards with councillor portraits" width="760">
  </a>
</p>

## How it works

The site's data is updated daily, thanks to a scheduled job fetching newly published webcasts, agendas, decisions and committee posts from City of Edinburgh Council each day and republishing the site. Footage of meetings is streamed directly in your browser from City of Edinburgh Council's Public-i webcasts (`video.m3u8` / MP4), only when you play a meeting.

## FAQ

**How do I share a specific speech or moment?**  
Click any speaker or item in a meeting's running order to jump straight to it, then copy the page address from your browser. Links include a timestamp (`?t=`) that opens the video at that exact point.

**How do I search across all meetings, or inside one meeting?**  
Use the search bar at the top of any page to search topics, debates, committees, wards and councillors. On a meeting page, click **Search this meeting** (located above the chaptered agenda items) to filter just that meeting's agenda and speakers.

**How do I find the councillors for my area?**  
Open **Councillors** in the top bar and type a neighbourhood, street area or ward name (for example, *Marchmont* or *Leith*), or click a party in the colour key to filter.

**Is this an official City of Edinburgh Council website?**  
No. It is an independent, unofficial project, aimed at improving the current experience for local residents who wish to keep up to date with council business. The original webcasts, papers and records are published on the [City of Edinburgh Council webcast portal](https://edinburgh.public-i.tv/core/portal/webcasts).

**Why are some speakers or timings wrong?**  
Speaker names and timestamps come from the Council's webcast metadata, which occasionally mislabels a speaker or overlaps items. Sometimes, the administrator will manually correct these data errors for the live site.

## Privacy

- **No cookies or third-party scripts:** The site enforces a strict Content Security Policy (`default-src 'none'`).
- **External connections:** Your browser only connects to `*.public-i.tv` when streaming meeting video, or if you follow an external link to official Council papers, webcasts or Parliament pages.

## Data sources and credits

- **Footage and stills:** City of Edinburgh Council, webcast by Public-i. Speakers are as listed on the webcast, which can be wrong.
- **Agendas, papers, minutes, portraits and councillor details:** City of Edinburgh Council.
- **Ward boundaries:** Copyright City of Edinburgh Council, contains Ordnance Survey data © Crown copyright and database right 2026. Open Government Licence v3.0.
- **MSPs and their portraits:** Contains information licensed under the [Scottish Parliament Copyright Licence](https://www.parliament.scot/about/copyright).
- **MPs and their portraits:** UK Parliament, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), cropped.
- **Constituency boundaries:** Office for National Statistics, Open Government Licence v3.0. Contains OS data © Crown copyright and database right 2026.
- **Street maps and place names:** [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
