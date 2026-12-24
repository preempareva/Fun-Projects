"""Builds the Data & BI pages (bi/) and the Web builds copies (web/) from the sibling repos.

Run from anywhere:  uv run --with pillow python Fun-Projects/tools/build_showcase.py
Sources (siblings of this repo):  ../Repos/Analyst, ../Repos/Cloud-Based-Bus-Pass-System, ../Repos/Experiments,
../Work/BI projects/Call center.  The output is committed, so Vercel needs no build step.
"""
import html
import re
import shutil
import subprocess
import sys
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PROJECTS = ROOT.parent
ANALYST = PROJECTS / "Repos" / "Analyst"
BUSPASS = PROJECTS / "Repos" / "Cloud-Based-Bus-Pass-System"
EXPERIMENTS = PROJECTS / "Repos" / "Experiments"
CALLCENTER = PROJECTS / "Work" / "BI projects" / "Call center"
GH_ANALYST = "https://github.com/preempareva/Analyst"


def gh_raw(rel: str) -> str:
    return f"{GH_ANALYST}/raw/main/" + urllib.parse.quote(rel)


def gh_tree(rel: str) -> str:
    return f"{GH_ANALYST}/tree/main/" + urllib.parse.quote(rel)


def fresh(d: Path) -> Path:
    # empty the folder rather than deleting it, so a shell or editor sitting in it does not block the build
    d.mkdir(parents=True, exist_ok=True)
    for child in d.iterdir():
        shutil.rmtree(child) if child.is_dir() else child.unlink()
    return d


# ---------------------------------------------------------------- Data & BI
# Pages and measures below were read from each .pbix (Report/Layout), so they match the real reports.
BI = [
    {
        "slug": "audit-risk", "ico": "🛡️", "c": "#f97316",
        "title": "Enterprise Audit Risk Analytics",
        "one": "One report across finance, procurement, HR and audit risk, so leadership sees spend, vendors, attrition and control risk side by side.",
        "questions": ["Where is spend going, and how far is it from budget?", "Which vendors and categories carry the most procurement spend?",
                      "Which departments have high attrition or salary pressure?", "Where are inherent, control and detection risk highest?"],
        "pages": [("Home", "Headline cards and a risk treemap by department"),
                  ("Executive Summary", "Total finance spend, finance variance %, average audit risk, average salary and attrition rate, with spend over time"),
                  ("Finance", "Spend by department and vendor, average spend per vendor, active vendors, contract status and the invoice table"),
                  ("Procurement", "Procurement spend, unique vendors and average PO value by category and month"),
                  ("HR", "Average salary, attrition rate and tenure by department and role"),
                  ("Audit Risk View", "Average audit, control and detection risk by department, with a risk gauge and drill table")],
        "data": "Four Kaggle sheets (AUDIT, FINANCE, HR, PROCUREMENT) cleaned in Excel and joined into one Enterprise Audit Master table.",
        "tools": ["Power BI", "DAX", "Excel", "Data modelling"],
        "dir": "Audit Risk Dashboard Project", "pbix": "Audit Risk Dashboard Project/Enterprise_Audit_Risk_Analytics.pbix",
        "shots": sorted((ANALYST / "Audit Risk Dashboard Project" / "Photos").glob("*.png")),
    },
    {
        "slug": "cricket-best-11", "ico": "🏏", "c": "#22c55e",
        "title": "T20 Cricket: picking the best 11",
        "one": "Scouting a T20 World Cup side from ball-by-ball data: every player scored for the role they would play, then a final 11.",
        "questions": ["Who are the best power hitters to open?", "Which anchors hold the middle order together?",
                      "Who finishes an innings, and which all-rounders add overs too?", "Which fast bowlers take wickets and keep the economy down?"],
        "pages": [("Parameter scoping", "Each role defined with its own measures and cut-offs (see the PDF)"),
                  ("Power Hitters / Openers", "Strike rate, batting average, boundary % and balls faced"),
                  ("Anchors / Middle Order", "Batting average and balls faced against strike rate"),
                  ("Finisher / Lower Order Anchor", "Strike rate at the death, innings batted and bowling style"),
                  ("All Rounders / Lower Middle Order", "Batting average and strike rate with economy and bowling strike rate"),
                  ("Specialist Fast Bowlers", "Wickets, bowling average, economy and dot-ball %"),
                  ("Final 11", "The chosen side, with per-match drill-downs for every player")],
        "data": "T20 World Cup match JSON flattened to CSV in Python (notebook below), then modelled in Power BI in stages.",
        "tools": ["Power BI", "Python", "pandas", "DAX"],
        "dir": "Cricket top 11", "pbix": "Cricket top 11/Data analysis project Cricket Best 11.pbix",
        "extra_pbix": [("Stage 3 report", "Cricket top 11/Stage-3.pbix")],
        "pdf": ANALYST / "Cricket top 11" / "Paramaeter Scoping.pdf",
        "notebook": ANALYST / "Cricket top 11" / "t20_data_preprocessing.ipynb",
        "shots": [],
    },
    {
        "slug": "zomato-sentiment", "ico": "🍽️", "c": "#ef4444",
        "title": "Zomato sentiment analysis",
        "one": "What people say about Zomato on Twitter: each tweet cleaned, scored for sentiment, and tracked against engagement over time.",
        "questions": ["Is overall sentiment positive or negative, and is it changing?", "What share of tweets is positive?",
                      "Do angry or happy tweets get more engagement?"],
        "pages": [("Overview", "Total tweets, overall sentiment, % positive and total engagement, with sentiment over time, the label split and engagement by label")],
        "data": "Scraped tweets cleaned and labelled positive, neutral or negative; the cleaned tables are in the repo.",
        "tools": ["Power BI", "Python", "NLP", "Excel"],
        "dir": "zomato_sentimental_analysis", "pbix": "zomato_sentimental_analysis/Zomato_Sentimental_Analysis.pbix",
        "shots": [ANALYST / "zomato_sentimental_analysis" / "dashboard picture.png"],
    },
    {
        "slug": "customer-churn", "ico": "📉", "c": "#a855f7",
        "title": "Customer churn and demographics",
        "one": "A telecom churn report: who is leaving, what they pay, which contracts they are on and how many support tickets they raised.",
        "questions": ["How many customers are at risk of churning?", "Do tech or admin tickets come before churn?",
                      "Which contracts, payment methods and charges churn most?", "How do gender, senior citizens and partners differ?"],
        "pages": [("Welcome", "Guide to the report"),
                  ("Churn", "Customers at risk, tech and admin tickets, monthly and yearly charges, contract type, payment method and demographics")],
        "data": "Telecom customer table: contract, charges, tickets, payment method and demographics.",
        "tools": ["Power BI", "DAX"],
        "dir": "Churn demographics", "pbix": "Churn demographics/churn deographics dashboard.pbix", "shots": [],
    },
    {
        "slug": "hr-analytics", "ico": "👥", "c": "#0ea5e9",
        "title": "HR analytics (2 dashboards)",
        "one": "Two HR reports: why people leave (attrition by role, overtime, income and travel), and how promotions and leavers moved year on year.",
        "questions": ["Which roles, departments and age groups lose the most people?", "Do overtime, income or business travel drive attrition?",
                      "Who was promoted in FY20, and who left?", "How balanced are gender and job levels across regions?"],
        "pages": [("Company HR: Demographics", "Headcount by gender, education field, age, work-life balance and distance from home"),
                  ("Company HR: Turnover analysis I", "Attrition by job role, department, business travel and years in role"),
                  ("Company HR: Turnover analysis II", "Attrition against monthly income, overtime, performance rating and job level"),
                  ("Employees by year", "FY20 promotions and leavers by region, job level, gender, time in level and FY19 rating")],
        "data": "An HR attrition dataset and a two-year employee snapshot (FY19 to FY20).",
        "tools": ["Power BI", "DAX"],
        "dir": "HR", "pbix": "HR/Company HR dashboard.pbix",
        "extra_pbix": [("Employees by year", "HR/employe by year dashboard.pbix")], "shots": [],
    },
    {
        "slug": "sales", "ico": "🛒", "c": "#eab308",
        "title": "Sales dashboard",
        "one": "A year of electronics orders: total sales, the best months and cities, the best-selling products and the hours people buy.",
        "questions": ["Which month and city sell the most?", "Which products sell the most units?", "What time of day should ads run?"],
        "pages": [("Overview", "Total sales and quantity, sales by month and city, a product treemap and the hourly pattern, with month, day and city slicers")],
        "data": "Twelve monthly order files combined into one sales table.",
        "tools": ["Power BI", "DAX"],
        "dir": "Sales", "pbix": "Sales/sales dashboard.pbix", "shots": [],
    },
    {
        "slug": "call-center", "ico": "📞", "c": "#14b8a6",
        "title": "Call centre performance",
        "one": "How a call centre is doing: calls answered and resolved, speed of answer and customer satisfaction, per agent and per month.",
        "questions": ["What share of calls are answered and resolved?", "Which agents are fastest and best rated?", "How do call volumes move month to month?"],
        "pages": [("Overview", "Satisfaction gauge, answered and resolved split, speed of answer, calls per month and an agent table, with agent and date slicers")],
        "data": "A call log with agent, date, answered, resolved, speed of answer and satisfaction rating.",
        "tools": ["Power BI", "DAX"],
        "dir": None, "pbix": None, "local_pbix": CALLCENTER / "call center dashboard.pbix", "shots": [],
    },
]

PAGE_CSS = """
  body { background: radial-gradient(1000px 500px at 0% -10%, color-mix(in srgb, var(--c) 18%, transparent) 0%, transparent 60%), var(--bg); }
  main { max-width: 960px; margin: 0 auto; padding: 2rem 1.2rem 4rem; }
  .back { display: inline-block; margin-bottom: 1.2rem; color: var(--muted); text-decoration: none; }
  .back:hover { color: var(--text); }
  .head { display: flex; gap: 1rem; align-items: center; margin-bottom: .6rem; }
  .ico { flex: none; width: 60px; height: 60px; border-radius: 16px; display: grid; place-items: center; font-size: 1.9rem;
    background: color-mix(in srgb, var(--c) 18%, var(--panel-2)); border: 1px solid color-mix(in srgb, var(--c) 35%, transparent); }
  h1 { font-size: clamp(1.5rem, 4vw, 2.1rem); margin: 0; letter-spacing: -.02em; }
  .lead { font-size: 1.05rem; max-width: 720px; }
  .tags { display: flex; gap: .35rem; flex-wrap: wrap; margin: .6rem 0 1.4rem; }
  .tags span { font-size: .75rem; padding: .15em .6em; border-radius: 99px; border: 1px solid var(--line); color: var(--muted); }
  section { margin: 2rem 0; }
  h2 { font-size: 1.1rem; color: color-mix(in srgb, var(--c) 70%, var(--text)); }
  ul.q { padding-left: 1.2rem; } ul.q li { margin: .25rem 0; }
  .pages { display: grid; gap: .6rem; }
  .pg { padding: .8rem 1rem; border: 1px solid var(--line); border-radius: 12px; background: var(--panel); }
  .pg b { display: block; margin-bottom: .15rem; }
  .pg span { color: var(--muted); font-size: .92rem; }
  .shots { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: .8rem; }
  .shots a { display: block; border-radius: 12px; overflow: hidden; border: 1px solid var(--line); }
  .shots img { display: block; width: 100%; height: auto; }
  .noshot { padding: 1rem; border: 1px dashed var(--line); border-radius: 12px; color: var(--muted); }
  .files { display: flex; gap: .6rem; flex-wrap: wrap; }
  .files a { padding: .55em 1em; border-radius: 10px; border: 1px solid var(--line); background: var(--panel); color: var(--text); text-decoration: none; }
  .files a:hover { border-color: var(--c); }
  .files a.primary { background: var(--c); color: #0b0d12; border-color: transparent; font-weight: 600; }
  iframe.pdf { width: 100%; height: 70vh; border: 1px solid var(--line); border-radius: 12px; background: #fff; }
  footer { margin-top: 3rem; color: var(--muted); font-size: .85rem; }
"""


def page(title: str, color: str, body: str, up: str = "../../") -> str:
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title)} · Preem's Projects</title>
<link rel="stylesheet" href="{up}shared/base.css">
<style>:root {{ --c: {color}; }}{PAGE_CSS}</style>
</head>
<body>
<main>
<a class="back" href="{up}#data">← All projects</a>
{body}
<footer>Part of <a href="{up}">Preem's Projects</a>.</footer>
</main>
</body>
</html>
"""


def build_bi() -> None:
    out = ROOT / "bi"
    fresh(out)
    for p in BI:
        d = out / p["slug"]
        d.mkdir()
        e = html.escape
        files = []
        if p.get("pbix"):
            files.append(f'<a class="primary" href="{gh_raw(p["pbix"])}">Download the Power BI file (.pbix)</a>')
        if p.get("local_pbix"):
            shutil.copy2(p["local_pbix"], d / "dashboard.pbix")
            files.append('<a class="primary" href="dashboard.pbix" download>Download the Power BI file (.pbix)</a>')
        for label, rel in p.get("extra_pbix", []):
            files.append(f'<a href="{gh_raw(rel)}">{e(label)} (.pbix)</a>')
        if p.get("pdf"):
            shutil.copy2(p["pdf"], d / "parameter-scoping.pdf")
            files.append('<a href="parameter-scoping.pdf">Parameter scoping (PDF)</a>')
        if p.get("notebook"):
            nb_html = d / "preprocessing.html"
            r = subprocess.run(["uvx", "--from", "nbconvert", "jupyter-nbconvert", "--to", "html", "--output-dir", str(d),
                                "--output", "preprocessing", str(p["notebook"])], capture_output=True, text=True)
            if r.returncode == 0 and nb_html.exists():
                files.append('<a href="preprocessing.html">Python preprocessing notebook</a>')
            else:
                print("notebook render failed:", r.stderr[-400:], file=sys.stderr)
        if p.get("dir"):
            files.append(f'<a href="{gh_tree(p["dir"])}">Data and files on GitHub</a>')

        shots = []
        for i, s in enumerate(p["shots"], 1):
            name = f"shot-{i}{s.suffix.lower()}"
            shutil.copy2(s, d / name)
            shots.append(f'<a href="{name}" target="_blank" rel="noopener"><img src="{name}" alt="{e(p["title"])}, page {i}" loading="lazy"></a>')
        shots_html = (f'<div class="shots">{"".join(shots)}</div>' if shots else
                      '<p class="noshot">No screenshots yet. Open the .pbix in Power BI Desktop (free) to explore the live report.</p>')
        pdf_html = ('<section><h2>Parameter scoping</h2><iframe class="pdf" src="parameter-scoping.pdf" title="Parameter scoping PDF"></iframe></section>'
                    if p.get("pdf") else "")
        body = f"""<div class="head"><div class="ico">{p["ico"]}</div><h1>{e(p["title"])}</h1></div>
<p class="lead">{e(p["one"])}</p>
<div class="tags">{"".join(f"<span>{e(t)}</span>" for t in p["tools"])}</div>
<div class="files">{"".join(files)}</div>
<section><h2>Questions it answers</h2><ul class="q">{"".join(f"<li>{e(q)}</li>" for q in p["questions"])}</ul></section>
<section><h2>Report pages</h2><div class="pages">{"".join(f'<div class="pg"><b>{e(a)}</b><span>{e(b)}</span></div>' for a, b in p["pages"])}</div></section>
<section><h2>Screens</h2>{shots_html}</section>
{pdf_html}
<section><h2>Data</h2><p>{e(p["data"])}</p></section>"""
        (d / "index.html").write_text(page(p["title"], p["c"], body), encoding="utf-8")
        print("bi:", p["slug"], f"({len(shots)} screenshots)")


# ---------------------------------------------------------------- Web builds
WEB = [  # (slug, source folder, entry file)
    ("synergy", EXPERIMENTS / "Synergywebsite", "index.html"),
    ("e-learning", EXPERIMENTS / "E-learningWebsite", "index.html"),
    ("infinite-scroll", EXPERIMENTS / "Infinitescroll", "index.html"),
    ("quiz", EXPERIMENTS / "SimpleQuizWebApp", "index.html"),
    ("google-clone", EXPERIMENTS / "GoogleClone" / "googleclone", "index.html"),
    ("airpods-landing", EXPERIMENTS / "ProductLandingPageAirpods", "index.html"),
    ("bicycle-product", EXPERIMENTS / "figmaproduct", "index.html"),
    ("calculator", EXPERIMENTS / "Calculator", "index.html"),
    ("signin-form", EXPERIMENTS / "SigninSignup Form", "index.html"),
    ("old-portfolio", EXPERIMENTS / "portfolio", "index.html"),
]
FCC = EXPERIMENTS / "Front end freeCodeCampwebDesign"
SKIP = shutil.ignore_patterns(".git", "*.scss", "scss", "*.php", "*.sql", "Dockerfile", "docker-compose*", "*.md", "*.txt", "demo-files", "demo.html",
                              "selection.json")


def shrink_photos(d: Path, max_w: int = 1600, min_kb: int = 300) -> None:
    """Re-encode large JPEGs for the web (needs Pillow: run the script with `uv run --with pillow`)."""
    try:
        from PIL import Image
    except ImportError:
        print("Pillow not installed: photos left at full size", file=sys.stderr)
        return
    for f in list(d.rglob("*.jpg")) + list(d.rglob("*.jpeg")):
        before = f.stat().st_size
        if before < min_kb * 1024:
            continue
        with Image.open(f) as im:
            im = im.convert("RGB")
            if im.width > max_w:
                im = im.resize((max_w, round(im.height * max_w / im.width)), Image.LANCZOS)
            im.save(f, "JPEG", quality=80, optimize=True, progressive=True)
        print(f"  shrank {f.name}: {before // 1024} KB -> {f.stat().st_size // 1024} KB")

BUSPASS_NOTE = """<div id="bp-note" style="position:fixed;left:12px;right:12px;bottom:12px;z-index:99999;max-width:640px;margin:0 auto;padding:12px 16px;border-radius:12px;background:#111827;color:#f9fafb;font:14px/1.45 system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.35)">
<b>Front-end preview.</b> Booking, renewal and pass management run on PHP and MySQL, which this static host cannot run.
<a href="https://github.com/preempareva/Cloud-Based-Bus-Pass-System" style="color:#93c5fd">See the full code</a> ·
<a href="../../#web" style="color:#93c5fd">All projects</a>
<button onclick="this.parentNode.remove()" style="float:right;background:none;border:0;color:#9ca3af;font-size:18px;cursor:pointer" aria-label="Close">×</button></div>
<script>document.addEventListener('click',function(e){var a=e.target.closest('a[href$=".php"],a[href*=".php?"]');if(a){e.preventDefault();var n=document.getElementById('bp-note');if(!n){location.reload();return;}n.style.outline='3px solid #f59e0b';setTimeout(function(){n.style.outline='';},1200);}});</script>
"""


def build_web() -> None:
    out = fresh(ROOT / "web")
    for slug, src, _entry in WEB:
        shutil.copytree(src, out / slug, ignore=SKIP)
        print("web:", slug)
    # freeCodeCamp exercises: copy each and add a small index
    fcc = out / "freecodecamp"
    shutil.copytree(FCC, fcc, ignore=SKIP)
    items = []
    for d in sorted(p for p in fcc.iterdir() if p.is_dir()):
        slug = re.sub(r"[^a-z0-9]+", "-", d.name.lower()).strip("-")
        d.rename(fcc / slug)
        items.append(f'<div class="pg"><a href="{slug}/"><b>{html.escape(d.name.title())}</b></a></div>')
    body = ('<div class="head"><div class="ico">🎓</div><h1>freeCodeCamp Responsive Web Design</h1></div>'
            f'<p class="lead">The {len(items)} pages built for the freeCodeCamp Responsive Web Design certificate.</p>'
            f'<section><div class="pages">{"".join(items)}</div></section>')
    (fcc / "index.html").write_text(page("freeCodeCamp", "#0a7d3b", body).replace('href="../../#data"', 'href="../../#web"'), encoding="utf-8")
    print("web: freecodecamp", len(items), "pages")
    # Bus pass: static front end plus a note on every page
    bp = out / "bus-pass"
    shutil.copytree(BUSPASS, bp, ignore=SKIP)
    for f in bp.glob("*.html"):
        t = f.read_text(encoding="utf-8", errors="replace")
        t = re.sub(r"</body>", BUSPASS_NOTE + "</body>", t, count=1, flags=re.I) if re.search(r"</body>", t, re.I) else t + BUSPASS_NOTE
        f.write_text(t, encoding="utf-8")
    print("web: bus-pass")
    shrink_photos(out)


if __name__ == "__main__":
    build_bi()
    build_web()
