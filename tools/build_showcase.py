"""Builds the Data & BI pages (bi/), the Research pages (research/), sitemap.xml and og.png from the sibling repos.

Run from the repo:  uv run --no-project --with pillow python tools/build_showcase.py   (add --no-og to keep og.png)
Sources (siblings of this repo):  ../Repos/Analyst, ../Work/BI projects/Call center.  The output is committed, so
Vercel needs no build step. build_web() (the Web builds copies, off the hub since 25 Dec 2026) also reads
../Repos/Cloud-Based-Bus-Pass-System and ../Repos/Experiments; it is kept but not run.
It also re-renders og.png (the share card) in headless Edge or Chrome from the live counts and warns when the hub's
hand-written counts are stale. Pillow makes the small WebP screenshots the BI pages show (full PNGs stay as links).
"""
import html
import re
import shutil
import subprocess
import sys
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = "https://preem-projects.vercel.app/"  # used for canonical links, share cards and the sitemap
PROJECTS = ROOT.parent
ANALYST = PROJECTS / "Repos" / "Analyst"
BUSPASS = PROJECTS / "Repos" / "Cloud-Based-Bus-Pass-System"
EXPERIMENTS = PROJECTS / "Repos" / "Experiments"
CALLCENTER = PROJECTS / "Work" / "BI projects" / "Call center"
GH_ANALYST = "https://github.com/preempareva/Analyst"


def own_shots(slug: str) -> list[Path]:
    """Report pages captured from the .pbix files in Power BI Desktop (tools/bi-shots/<slug>/page-NN.png)."""
    return sorted((ROOT / "tools" / "bi-shots" / slug).glob("page-*.png"))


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
        "shots": own_shots("cricket-best-11"),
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
        "dir": "Churn demographics", "pbix": "Churn demographics/churn deographics dashboard.pbix", "shots": own_shots("customer-churn"),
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
        "extra_pbix": [("Employees by year", "HR/employe by year dashboard.pbix")], "shots": own_shots("hr-analytics"),
    },
    {
        "slug": "sales", "ico": "🛒", "c": "#eab308",
        "title": "Sales dashboard",
        "one": "A year of electronics orders: total sales, the best months and cities, the best-selling products and the hours people buy.",
        "questions": ["Which month and city sell the most?", "Which products sell the most units?", "What time of day should ads run?"],
        "pages": [("Overview", "Total sales and quantity, sales by month and city, a product treemap and the hourly pattern, with month, day and city slicers")],
        "data": "Twelve monthly order files combined into one sales table.",
        "tools": ["Power BI", "DAX"],
        "dir": "Sales", "pbix": "Sales/sales dashboard.pbix", "shots": own_shots("sales"),
    },
    {
        "slug": "call-center", "ico": "📞", "c": "#14b8a6",
        "title": "Call centre performance",
        "one": "How a call centre is doing: calls answered and resolved, speed of answer and customer satisfaction, per agent and per month.",
        "questions": ["What share of calls are answered and resolved?", "Which agents are fastest and best rated?", "How do call volumes move month to month?"],
        "pages": [("Overview", "Satisfaction gauge, answered and resolved split, speed of answer, calls per month and an agent table, with agent and date slicers")],
        "data": "A call log with agent, date, answered, resolved, speed of answer and satisfaction rating.",
        "tools": ["Power BI", "DAX"],
        "dir": None, "pbix": None, "local_pbix": CALLCENTER / "call center dashboard.pbix", "shots": own_shots("call-center"),
    },
]

# Story text: from Preem's Notion ("Study for Job" > Projects) where it exists, figures read off each report.
STORIES = {
"audit-risk": dict(
  eyebrow="Power BI · Finance, HR, procurement and audit",
  story=["I wanted to see how data flows inside a real company, so I took Kaggle datasets for Finance, HR, Procurement and Audit and treated them as if they all belonged to one organisation.",
         "Each dataset came in a different shape. I cleaned them in Excel first (column names, blanks, department keys that could actually join), then used Power Query to bring them together and built relationships so the tables could talk to each other.",
         "On top of that model I built a page per department and one executive view. That is where it got interesting: spending swung a lot, procurement leaned on a few vendors, attrition was creeping up, and one department stood out on audit risk."],
  found=[("463M", "total spend tracked", "Across invoices from every department, with a 30% variance against budget."),
         ("3.39%", "attrition rate", "Low overall, but most leavers sat in a single department (65% of them in D004)."),
         ("13.27", "average audit risk score", "Department D005 carried the highest average risk, the first place an auditor should look."),
         ("4 → 1", "datasets into one model", "Finance, HR, procurement and audit joined on department, so a filter on one moves them all.")],
  steps=[("Clean", "Excel: fixed column names, removed blanks, made department IDs consistent across four sheets."),
         ("Combine", "Power Query: appended and merged the sheets into an Enterprise Audit Master table."),
         ("Model", "Relationships on department, plus DAX measures for variance %, attrition rate and average risk."),
         ("Report", "Six pages: home, executive summary, then finance, procurement, HR and audit risk views.")]),
"cricket-best-11": dict(
  eyebrow="Power BI · Python · T20 World Cup",
  story=["The question: if you had to pick a T20 World Cup side from the numbers alone, who makes the 11?",
         "I took ball-by-ball T20 World Cup data, flattened the match JSON into tables with Python and pandas, and made sure every player's numbers were consistent before anything went into Power BI.",
         "Instead of ranking everyone on one stat, I defined what each role needs (an opener needs strike rate and boundary %, an anchor needs average and balls faced, a fast bowler needs wickets, economy and dot balls) and scored players only for the role they would play. The last page puts the chosen side together."],
  found=[("98.67", "Virat Kohli's batting average", "The anchor of the side, at a strike rate of 136."),
         ("189.68", "Suryakumar Yadav's strike rate", "The fastest scorer who also averaged almost 60."),
         ("154.5", "the final 11's combined strike rate", "With a combined batting average of 39.6."),
         ("6", "roles scored separately", "Openers, anchors, finishers, all-rounders, fast bowlers and the final 11, each with its own cut-offs (see the PDF).")],
  steps=[("Scope", "Wrote down the measures and cut-offs for each role before touching the data (Parameter scoping PDF)."),
         ("Prepare", "Python notebook: match JSON to batting and bowling tables, cleaned names and innings."),
         ("Score", "DAX measures for strike rate, boundary %, economy, dot-ball % and averages per player."),
         ("Pick", "One page per role with a shortlist, then the final 11 with per-match drill-downs.")]),
"zomato-sentiment": dict(
  eyebrow="Power BI · Python · NLP",
  story=["I wanted to understand how people actually reacted to Zomato's IPO online: not the share price, but the conversation.",
         "The Kaggle Twitter dataset had thousands of tweets with likes, retweets, replies and hashtags, and it was messy. In Python and Excel I removed duplicates, kept English tweets, and stripped links, emojis and noise.",
         "Then I scored every tweet for sentiment, worked out its engagement, and built a dashboard that follows both through the IPO weeks."],
  found=[("9,571", "tweets analysed", "With 130K likes, retweets and replies between them."),
         ("69%", "were neutral", "Most tweets just shared news. Of the ones that took a side, positive far outnumbered negative."),
         ("27%", "were positive", "Enough to make the overall sentiment score positive."),
         ("~1.4×", "engagement on positive tweets", "Positive tweets averaged about 17 interactions each, neutral ones about 12: excitement spread faster.")],
  steps=[("Clean", "Python: de-duplicated, filtered to English, removed links, emojis and handles."),
         ("Score", "Labelled each tweet positive, neutral or negative and added an engagement total."),
         ("Model", "Daily sentiment, engagement and tweet counts, plus a year-by-label table."),
         ("Report", "One page: headline cards, sentiment over time, the label split and engagement per label.")]),
"customer-churn": dict(
  eyebrow="Power BI · Telecom churn",
  story=["A telecom company loses money every time a customer leaves, so the useful question is who is likely to leave next, and why.",
         "I modelled a telecom customer table (contract, charges, support tickets, payment method and demographics) and built one page that puts the risk, the money and the customer profile side by side, with a welcome page that explains the report."],
  found=[("7,043", "customers in the base", "Each with contract, charges, services and support history."),
         ("6,587", "support tickets", "2,955 technical and 3,632 admin. Admin issues outnumber technical ones."),
         ("< 1 year", "is where churn is highest", "New customers leave most; the share falls as tenure grows."),
         ("3.9K", "on month-to-month contracts", "More than twice the 1.7K on two-year contracts, and the easiest to walk away from.")],
  steps=[("Model", "One customer table with measures for customers at risk, ticket counts and charges."),
         ("Segment", "Churn by tenure band, contract type, payment method and internet service."),
         ("Report", "A welcome page and a churn page with demographics, account and services panels.")]),
"hr-analytics": dict(
  eyebrow="Power BI · HR",
  story=["HR reports usually arrive late and by hand. I wanted a view that shows, at a glance, who is leaving, which teams are stretched and whether promotions are fair.",
         "I cleaned the HR data in Excel (dates, errors, consistent employee records), loaded it into Power BI and built measures for attrition, overtime and job level. A second report follows the same company from FY19 to FY20: promotions, leavers and the gender split at each level.",
         "Once it was built, it was clear which teams were overworked and where people were leaving, which is the kind of thing HR can plan around instead of reporting after the fact."],
  found=[("16%", "attrition", "237 of 1,470 employees left."),
         ("56%", "of leavers were in R&D", "133 people, with Sales next at 92 (39%)."),
         ("62", "lab technicians left", "The most of any role, ahead of sales executives (57) and research scientists (47). The lowest-paid roles lose the most people."),
         ("87.5%", "of executives are men", "Women are 53% of junior officers but only 12.5% at the top level in the FY20 promotions report.")],
  steps=[("Clean", "Excel: fixed dates and errors, made employee records consistent."),
         ("Measure", "DAX for attrition count and rate, overtime, income and job level."),
         ("Report 1", "Company HR: demographics and two turnover pages."),
         ("Report 2", "Employees by year: FY20 promotions and leavers by level, gender and FY19 rating.")]),
"sales": dict(
  eyebrow="Power BI · Retail",
  story=["A retail sales dataset from Kaggle with every order, product and city. The aim was to see which products and months actually drive revenue and which drag it down.",
         "I cleaned it in Excel (missing values, inconsistent formats) and built one dashboard with sales by month and city, a product treemap and units by product, all filtered by month, day and city.",
         "It makes it easy to spot which products are worth pushing and when promotions would land best."],
  found=[("$34.49M", "total sales in the year", "From twelve monthly order files combined."),
         ("$4.6M", "in December, the best month", "October to December is the peak; January is the low at $1.8M."),
         ("2.5×", "December vs January", "Sales more than double from the slowest month to the busiest."),
         ("Batteries", "sell the most units", "AAA and AA batteries top quantity ordered, ahead of USB-C and Lightning cables.")],
  steps=[("Combine", "Twelve monthly CSVs appended into one sales table."),
         ("Clean", "Removed blank and header rows, fixed types, split date and city."),
         ("Report", "Sales by month and city, product treemap, quantity by product, with slicers.")]),
"call-center": dict(
  eyebrow="Power BI · Operations",
  story=["A call centre lives on three numbers: how many calls get answered, how many get resolved, and how happy people are afterwards.",
         "I built a one-page report from a three-month call log that shows those three numbers for the whole team and for each of the eight agents, with agent, resolved and date filters."],
  found=[("81%", "of calls answered", "4,054 of about 5,000; roughly 300 a month went unanswered."),
         ("90%", "of answered calls resolved", "3,646 resolved."),
         ("67.5 s", "average speed of answer", "Joe was slowest at 71 s and also had the lowest rating (3.33)."),
         ("3.40 / 5", "average satisfaction", "Martha rated highest at 3.47; ratings sit in a tight band across all eight agents.")],
  steps=[("Model", "Call log with measures for answered, resolved, speed of answer and satisfaction."),
         ("Report", "Satisfaction gauge, answered and resolved splits, calls per month and an agent league table.")]),
}

PAGE_CSS = """
  .page { max-width: 1000px; margin: 0 auto; padding: 0 1.25rem 3rem; }
  .crumbs { display: flex; align-items: center; gap: .5rem; }
  .back { display: inline-flex; align-items: center; min-height: 40px; font: 500 .78rem var(--mono); text-transform: uppercase; letter-spacing: .1em; color: var(--muted); text-decoration: none; }
  .back:hover { color: var(--text); }
  .intro { padding: clamp(1.6rem, 5vw, 3rem) 0 .4rem; }
  .head { display: flex; gap: 1rem; align-items: center; margin-bottom: 1rem; }
  .ico { flex: none; width: 60px; height: 60px; border-radius: 16px; display: grid; place-items: center; font-size: 1.8rem;
    background: color-mix(in srgb, var(--c) 14%, var(--panel-2)); border: 1px solid color-mix(in srgb, var(--c) 30%, var(--line)); }
  h1 { font-size: clamp(2rem, 6vw, 3.4rem); line-height: 1.05; letter-spacing: -.035em; margin: 0; }
  .lead { font-size: 1.12rem; max-width: 720px; color: var(--muted); margin: 0 0 1.1rem; }
  .intro .tags { margin: 0 0 1.4rem; }
  .files { display: flex; gap: .6rem; flex-wrap: wrap; }
  section { margin: 3.2rem 0; }
  h2 { font-size: clamp(1.5rem, 3.6vw, 2.1rem); letter-spacing: -.03em; margin: 0 0 1rem; }
  h2 em { font-family: var(--serif); font-style: italic; font-weight: 400; color: var(--accent-text); letter-spacing: 0; }
  section > .eyebrow { margin-bottom: .45rem; }
  .story p:not(.eyebrow) { font-size: 1.06rem; max-width: 720px; margin: 0 0 1rem; }
  .story h2 + p:not(.eyebrow) { font-family: var(--display); font-size: clamp(1.2rem, 2.6vw, 1.45rem); line-height: 1.4; letter-spacing: -.01em; }
  .found { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: .8rem; }
  .stat { padding: 1.2rem 1.2rem 1.1rem; }
  .stat .n { display: block; font: 600 clamp(1.7rem, 4vw, 2.3rem)/1.1 var(--display); letter-spacing: -.03em; color: var(--text); }
  .stat .l { display: block; font: 500 .7rem/1.5 var(--mono); text-transform: uppercase; letter-spacing: .1em; color: var(--accent-text); margin: .45rem 0 .5rem; }
  .stat p { margin: 0; color: var(--muted); font-size: .92rem; }
  .steps { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: .8rem; counter-reset: s; }
  .step { padding: 1.1rem 1.2rem; counter-increment: s; }
  .step b { display: flex; gap: .55rem; align-items: baseline; font-family: var(--display); font-size: 1.05rem; margin-bottom: .3rem; }
  .step b::before { content: counter(s, decimal-leading-zero); font: 500 .72rem var(--mono); color: var(--muted); }
  .step span { color: var(--muted); font-size: .93rem; }
  ul.q { padding-left: 1.2rem; margin: 0; } ul.q li { margin: .35rem 0; }
  .pages { display: grid; gap: .6rem; }
  .pg { padding: .95rem 1.2rem; border-radius: 16px; }
  .pg b { display: block; margin-bottom: .15rem; font-family: var(--display); }
  .pg span { color: var(--muted); font-size: .93rem; }
  .shots { display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: .9rem; }
  .shots a { display: block; border-radius: 14px; overflow: hidden; border: 1px solid var(--line); background: var(--panel); box-shadow: var(--shadow); transition: transform .2s, border-color .2s; }
  .shots a:hover { transform: translateY(-2px); border-color: color-mix(in srgb, var(--c) 50%, var(--line)); }
  .shots img { display: block; width: 100%; height: auto; }
  .shots:has(> a:only-child) { grid-template-columns: 1fr; }
  .noshot { padding: 1rem; border: 1px dashed var(--line); border-radius: 14px; color: var(--muted); }
  iframe.pdf { width: 100%; height: 70vh; border: 1px solid var(--line); border-radius: 14px; background: #fff; }
  .data p { max-width: 720px; color: var(--muted); }
  footer { margin-top: 3.5rem; padding-top: 1.2rem; border-top: 1px solid var(--line); font-size: .88rem; }
"""


def page(title: str, color: str, body: str, up: str = "../../", desc: str = "", path: str = "", back: str = "#data",
         image: str = "", image_alt: str = "") -> str:
    e = html.escape
    url = SITE + path
    img = SITE + (image or "og.png")
    alt = image_alt or (f"{title}: the report" if image else "Preem's Projects")
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(title)} · Preem's Projects</title>
<meta name="description" content="{e(desc)}">
<link rel="canonical" href="{url}">
<meta name="theme-color" content="#0a0a0b">
<meta name="color-scheme" content="dark light">
<link rel="icon" href="{up}favicon.ico" sizes="48x48">
<link rel="icon" href="{up}favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="{up}apple-touch-icon.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Preem's Projects">
<meta property="og:url" content="{url}">
<meta property="og:title" content="{e(title)}">
<meta property="og:description" content="{e(desc)}">
<meta property="og:image" content="{img}">
<meta property="og:image:alt" content="{e(alt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{e(title)}">
<meta name="twitter:description" content="{e(desc)}">
<meta name="twitter:image" content="{img}">
<script src="{up}shared/theme.js"></script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Instrument+Serif:ital@1&family=JetBrains+Mono:wght@500&family=Space+Grotesk:wght@500;600&display=swap">
<link rel="stylesheet" href="{up}shared/base.css">
<link rel="stylesheet" href="{up}shared/site.css">
<style>:root {{ --c: {color}; }}{PAGE_CSS}</style>
</head>
<body>
<a class="skip" href="#main">Skip to the content</a>
<div class="page">
<div class="topbar">
  <a class="brand" href="{up}"><span class="dot" aria-hidden="true"></span>Preem's Projects</a>
  <nav class="topnav" aria-label="Elsewhere"><a href="https://preempareva.vercel.app">Portfolio</a><span data-theme-toggle></span></nav>
</div>
<nav class="crumbs" aria-label="Breadcrumb"><a class="back" href="{up}{back}">← All projects</a></nav>
<main id="main" tabindex="-1">
{body}
</main>
<footer>Part of <a href="{up}">Preem's Projects</a> · <a href="https://preempareva.vercel.app">Portfolio</a></footer>
<script>document.querySelectorAll('.card').forEach(c => c.addEventListener('pointermove', e => {{ const r = c.getBoundingClientRect(); c.style.setProperty('--mx', (e.clientX - r.left) + 'px'); c.style.setProperty('--my', (e.clientY - r.top) + 'px'); }}));</script>
</div>
</body>
</html>
"""


def web_thumb(src: Path, dest: Path, width: int = 800) -> tuple[int, int] | None:
    """Writes a small WebP for the screenshot grid (the full PNG stays as the link). Returns its size, or None
    without Pillow, in which case the page shows the PNG itself."""
    try:
        from PIL import Image
    except ImportError:
        print("Pillow not installed: screenshots shown at full size", file=sys.stderr)
        return None
    with Image.open(src) as im:
        im = im.convert("RGB")
        if im.width > width:
            im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
        im.save(dest, "WEBP", quality=82, method=6)
        return im.size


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
            size = web_thumb(d / name, d / f"shot-{i}.webp")
            img = (f'<img src="shot-{i}.webp" width="{size[0]}" height="{size[1]}"' if size else f'<img src="{name}"')
            shots.append(f'<a href="{name}" target="_blank" rel="noopener">{img} alt="{e(p["title"])} report, page {i} (opens full size)"'
                         ' loading="lazy" decoding="async"></a>')
        shots_html = (f'<div class="shots">{"".join(shots)}</div>' if shots else
                      '<p class="noshot">No screenshots yet. Open the .pbix in Power BI Desktop (free) to explore the live report.</p>')
        pdf_html = ('<section><p class="eyebrow">Method</p><h2>Parameter <em>scoping</em></h2><iframe class="pdf" src="parameter-scoping.pdf" title="Parameter scoping PDF" loading="lazy"></iframe></section>'
                    if p.get("pdf") else "")
        st = STORIES.get(p["slug"], {})
        story_html = (f'<section class="story"><p class="eyebrow">The story</p><h2>Why I <em>built it</em></h2>{"".join(f"<p>{e(x)}</p>" for x in st["story"])}</section>'
                      if st.get("story") else "")
        found_html = (f'<section><p class="eyebrow">Findings</p><h2>What the data <em>showed</em></h2><div class="found">'
                      + "".join(f'<div class="card stat"><span class="n">{e(n)}</span><span class="l">{e(l)}</span><p>{e(t)}</p></div>' for n, l, t in st["found"])
                      + '</div></section>') if st.get("found") else ""
        steps_html = (f'<section><p class="eyebrow">Process</p><h2>How I <em>built it</em></h2><div class="steps">'
                      + "".join(f'<div class="card step"><b>{e(a)}</b><span>{e(b)}</span></div>' for a, b in st["steps"])
                      + '</div></section>') if st.get("steps") else ""
        body = f"""<header class="intro"><p class="eyebrow">Data &amp; BI <b>/</b> {e(st.get("eyebrow", "Power BI"))}</p>
<div class="head"><div class="ico" aria-hidden="true">{p["ico"]}</div><h1>{e(p["title"])}</h1></div>
<p class="lead">{e(p["one"])}</p>
<div class="tags">{"".join(f"<span>{e(t)}</span>" for t in p["tools"])}</div>
<div class="files">{"".join(files)}</div></header>
{story_html}
{found_html}
<section><p class="eyebrow">Screens</p><h2>The <em>report</em></h2>{shots_html}</section>
{steps_html}
<section><p class="eyebrow">Scope</p><h2>Questions it <em>answers</em></h2><ul class="q">{"".join(f"<li>{e(q)}</li>" for q in p["questions"])}</ul></section>
<section><p class="eyebrow">Pages</p><h2>What is <em>inside</em></h2><div class="pages">{"".join(f'<div class="card pg"><b>{e(a)}</b><span>{e(b)}</span></div>' for a, b in p["pages"])}</div></section>
{pdf_html}
<section class="data"><p class="eyebrow">Data</p><h2>Where it <em>came from</em></h2><p>{e(p["data"])}</p></section>"""
        (d / "index.html").write_text(page(p["title"], p["c"], body, desc=p["one"], path=f'bi/{p["slug"]}/',
                                           image=f'bi/{p["slug"]}/shot-1.png' if shots else ""), encoding="utf-8")
        print("bi:", p["slug"], f"({len(shots)} screenshots)")


# ---------------------------------------------------------------- Research
IEEE_PAPER_URL = "https://drive.google.com/drive/folders/1z9_qSjS0JGott94XLTQAfEh279M7G65R"
RESEARCH = [
    {
        "slug": "nft-ticketing", "ico": "🎟️", "c": "#6366f1",
        "title": "Festival NFT ticketing",
        "one": "Third-year IPD project and IEEE HSWTech-2025 paper: festival tickets sold as NFTs on Ethereum, with a resale "
               "market where every resale pays the organiser a 10% commission, so scalping and fake tickets stop paying off.",
        "tools": ["Solidity", "Hardhat", "OpenZeppelin", "Next.js", "TypeScript", "wagmi", "RainbowKit", "Ethereum"],
        "links": [(IEEE_PAPER_URL, "Read the paper (IEEE HSWTech-2025)", True),
                  ("https://github.com/Aryaj07/festival-nft-ticketing", "Code on GitHub", False)],
        "problem": ["Paper tickets and PDFs are easy to fake or sell twice.",
                    "Scalpers resell at any price and the organiser sees none of it.",
                    "A buyer cannot check who really owns a ticket before paying."],
        "flow": [
            ("Organiser creates a festival", "A wallet with the minter role sets the name, date, price and ticket count. The date must be in the future."),
            ("Fans buy on the primary market", "Paying the exact price mints an ERC-721 ticket straight to the buyer's wallet and lowers the tickets left."),
            ("Owners list on the secondary market", "Only the wallet that holds a ticket can list it, set a price or take it off sale."),
            ("Resale pays the organiser", "On every resale the contract moves the NFT, sends 10% to the organiser and the rest to the seller, and logs the commission per ticket."),
            ("Admin controls", "Admins can pause all sales and blacklist wallets caught scalping; a factory contract caps a festival at 10,000 tickets."),
        ],
        "app": [("Primary market", "Active festivals with price and tickets left"), ("Marketplace", "Tickets listed for resale"),
                ("My tickets", "Tickets the connected wallet owns, with list and unlist"), ("Create festival", "Form for organisers"),
                ("Admin", "Pause, blacklist and total commission earned")],
        "run": "Runs on a local chain: deploy the contracts to Ganache with Hardhat, then start the Next.js app and connect MetaMask. "
               "It is not deployed to a public network, so there is no live version to open.",
    },
]


def build_research() -> None:
    out = ROOT / "research"
    fresh(out)
    e = html.escape
    for p in RESEARCH:
        d = out / p["slug"]
        d.mkdir()
        files = "".join(f'<a{" class=\"primary\"" if primary else ""} href="{e(h)}" target="_blank" rel="noopener">{e(t)} ↗</a>'
                        for h, t, primary in p["links"])
        body = f"""<header class="intro"><p class="eyebrow">Research <b>/</b> IEEE HSWTech-2025 · third-year IPD</p>
<div class="head"><div class="ico" aria-hidden="true">{p["ico"]}</div><h1>{e(p["title"])}</h1></div>
<p class="lead">{e(p["one"])}</p>
<div class="tags">{"".join(f"<span>{e(t)}</span>" for t in p["tools"])}</div>
<div class="files">{files}</div></header>
<section><p class="eyebrow">The problem</p><h2>Why tickets <em>break</em></h2><ul class="q">{"".join(f"<li>{e(q)}</li>" for q in p["problem"])}</ul></section>
<section><p class="eyebrow">Smart contracts</p><h2>How a ticket <em>moves</em></h2><div class="steps">{"".join(f'<div class="card step"><b>{e(a)}</b><span>{e(b)}</span></div>' for a, b in p["flow"])}</div></section>
<section><p class="eyebrow">Next.js app</p><h2>What you <em>see</em></h2><div class="pages">{"".join(f'<div class="card pg"><b>{e(a)}</b><span>{e(b)}</span></div>' for a, b in p["app"])}</div></section>
<section class="data"><p class="eyebrow">Running it</p><h2>Try it <em>locally</em></h2><p>{e(p["run"])}</p></section>"""
        (d / "index.html").write_text(page(p["title"], p["c"], body, desc=p["one"], path=f'research/{p["slug"]}/', back="#research"),
                                      encoding="utf-8")
        print("research:", p["slug"])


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
    # Experiments/portfolio is left out: its index.html, styles.css and script.js are empty files.
]
FCC = EXPERIMENTS / "Front end freeCodeCampwebDesign"
FCC_NAMES = {  # folder slug -> name shown on the index (the folder names have typos; the URLs keep them)
    "acess-with-quiz": "Accessibility quiz", "balance-sheet": "Balance sheet", "cat": "Cat photo app",
    "cert-survey-form": "Survey form (certificate project)", "coffe-menu": "Cafe menu", "color": "Colored markers",
    "ferris-wheel-anima": "Ferris wheel animation", "form": "Registration form",
    "porduct-landing-page-freecodecamp": "Product landing page (certificate project)",
    "portfolio": "Personal portfolio (certificate project)", "technical-doc-page": "Technical documentation page (certificate project)",
    "topography-with-nutrition-label": "Nutrition label (typography)", "tribute-page": "Tribute page (certificate project)",
}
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


def badge(text: str, bg: str, fg: str = "#fff") -> str:
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160">'
            f'<rect width="160" height="160" rx="28" fill="{bg}"/><text x="80" y="95" text-anchor="middle" '
            f'font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="{40 if len(text) <= 4 else 30}" font-weight="800" fill="{fg}">{text}</text></svg>')


# Files the original builds point at but never had (or loaded from links that have since died). Each fix is
# applied after the copy, so re-running the build keeps them.
WEB_FILES = {
    "infinite-scroll/images/html.svg": badge("HTML", "#e34f26"),
    "infinite-scroll/images/css.svg": badge("CSS", "#1572b6"),
    "infinite-scroll/images/angular.svg": badge("NG", "#dd0031"),
    "infinite-scroll/images/figma.svg": badge("Figma", "#1e1e1e"),
    "airpods-landing/headphones.svg": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" fill="none" stroke="#111" stroke-width="4" stroke-linecap="round"><path d="M10 40v-8a22 22 0 0 1 44 0v8"/><rect x="8" y="38" width="12" height="18" rx="5" fill="#111"/><rect x="44" y="38" width="12" height="18" rx="5" fill="#111"/></svg>',
    "e-learning/logo.svg": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><circle cx="32" cy="32" r="30" fill="#f59e0b"/><path d="M12 28l20-10 20 10-20 10z" fill="#1f2937"/><path d="M20 32v9c0 3 5 6 12 6s12-3 12-6v-9l-12 6z" fill="#1f2937"/><path d="M50 29v12" stroke="#1f2937" stroke-width="3"/></svg>',
    "bicycle-product/img/ion-bicycle-outline.svg": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="64" height="64" fill="none" stroke="#fff" stroke-width="32" stroke-linecap="round" stroke-linejoin="round"><circle cx="388" cy="320" r="76"/><circle cx="124" cy="320" r="76"/><path d="M256 360v-88l-64-56 96-64 48 72h52M124 320l68-104h96l100 104M320 112a24 24 0 1 0 0-1"/></svg>',
    "bicycle-product/img/radix-icons-dropdown-menu.svg": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 15 15" width="32" height="32" fill="#fff"><rect x="1.5" y="3" width="12" height="1.2" rx=".6"/><rect x="1.5" y="6.9" width="12" height="1.2" rx=".6"/><rect x="1.5" y="10.8" width="12" height="1.2" rx=".6"/></svg>',
    "bicycle-product/globals.css": ('@import url("https://fonts.googleapis.com/css2?family=Inter:ital,wght@0,900;1,900&family=Inconsolata:wght@500;900'
                                    '&family=Junge&family=Jura&family=Khula:wght@600&display=swap");\n'
                                    '* { box-sizing: border-box; -webkit-font-smoothing: antialiased; }\n'
                                    'html, body { margin: 0; height: 100%; }\nbutton:focus-visible { outline: 2px solid #4a90e2; }\n'
                                    'a { text-decoration: none; }\n'),
    "signin-form/img/log.svg": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="400" height="300"><rect x="70" y="40" width="260" height="190" rx="18" fill="#fff" opacity=".95"/><rect x="95" y="70" width="210" height="26" rx="13" fill="#4481eb" opacity=".25"/><rect x="95" y="110" width="210" height="26" rx="13" fill="#4481eb" opacity=".25"/><rect x="140" y="160" width="120" height="34" rx="17" fill="#4481eb"/><circle cx="110" cy="83" r="6" fill="#4481eb"/><circle cx="110" cy="123" r="6" fill="#4481eb"/><path d="M60 260h280" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".7"/></svg>',
}
WEB_EDITS = {  # file -> [(old, new)]; old must be present
    "infinite-scroll/index.html": [("./images/html.png", "./images/html.svg"), ("./images/css.png", "./images/css.svg"),
                                   ("./images/angular.png", "./images/angular.svg"), ("./images/figma.png", "./images/figma.svg")],
    "airpods-landing/index.html": [("<title></title>", "<title>AirPods landing page</title>"),
                                   (re.compile(r'src="https://media\.licdn\.com/[^"]*"'), 'src="headphones.svg"')],
    "e-learning/index.html": [(re.compile(r'src="https://encrypted-tbn0\.gstatic\.com/[^"]*"'), 'src="logo.svg"'),
                              ('href="+91 123456789"', 'href="tel:+91123456789"')],
    "bicycle-product/index.html": [("<head>", "<head>\n    <title>Bicycle product page</title>")],
    "bicycle-product/style.css": [(re.compile(r'"(Inter|Inconsolata|Junge|Jura|Khula)-[A-Za-z]+"'), r'"\1"'),
                                  (re.compile(r'"jsMath-cmbx10-Regular"'), '"Georgia", serif'),
                                  # the blue panel comes later in the page and hid the logo's bicycle
                                  ("  .desktop .ion-bicycle-outline {\n    position: absolute;",
                                   "  .desktop .ion-bicycle-outline {\n    position: absolute;\n    z-index: 2;")],
    "signin-form/index.html": [(re.compile(r'<script\s+src="https://kit\.fontawesome\.com/[^"]*"\s+crossorigin="anonymous"\s*></script>'),
                                '<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.2/css/all.min.css" />'),
                               ('href="styles.css"', 'href="styles1.css"')],
    "synergy/index.html": [('<script src="script.js"></script>', ""), (re.compile(r'\s*<img src="">'), "")],
    # freeCodeCamp folders are named by their slug once copied
    "freecodecamp/cert-survey-form/index.html": [("<head>", "<head>\n    <title>Survey form</title>")],
    "freecodecamp/cert-survey-form/styles.css": [(re.compile(r'url\(https://shots\.codepen\.io/[^)]*\)'),
                                                  "linear-gradient(135deg, #1b1b32 0%, #3b3b4f 60%, #0a0a23 100%)")],
    "freecodecamp/porduct-landing-page-freecodecamp/index.html": [("<head>", "<head>\n    <title>Product landing page</title>")],
    "freecodecamp/portfolio/index.html": [("<head>", "<head>\n    <title>Portfolio</title>"),
                                          ('href="prempareva12@gmail.com"', 'href="mailto:prempareva12@gmail.com"'),
                                          ('href="+91    8788798100"', 'href="tel:+918788798100"')],
}


def patch_web(out: Path) -> None:
    for rel, text in WEB_FILES.items():
        f = out / rel
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(text, encoding="utf-8", newline="\n")
    for rel, edits in WEB_EDITS.items():
        f = out / rel
        t = f.read_text(encoding="utf-8")
        for old, new in edits:
            if new and new in t and (isinstance(old, re.Pattern) or old in new):
                continue  # already applied (keeps --patch-only safe to run twice)
            if isinstance(old, re.Pattern):
                t2 = old.sub(new, t)
            else:
                t2 = t.replace(old, new)
            if t2 == t and not (new == "" or "\\" in new or new in t):  # silent when it was applied before
                print(f"  patch did nothing in {rel}: {old if isinstance(old, str) else old.pattern}", file=sys.stderr)
            t = t2
        f.write_text(t, encoding="utf-8", newline="\n")
    print("web: patched", len(WEB_FILES), "files and", len(WEB_EDITS), "pages")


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
        items.append(f'<div class="pg"><a href="{slug}/"><b>{html.escape(FCC_NAMES.get(slug, d.name.title()))}</b></a></div>')
    lead = f"The {len(items)} pages built for the freeCodeCamp Responsive Web Design certificate."
    body = ('<div class="head"><div class="ico" aria-hidden="true">🎓</div><h1>freeCodeCamp Responsive Web Design</h1></div>'
            f'<p class="lead">{lead}</p>'
            f'<section><div class="pages">{"".join(items)}</div></section>')
    (fcc / "index.html").write_text(page("freeCodeCamp", "#0a7d3b", body, desc=lead, path="web/freecodecamp/", back="#web"), encoding="utf-8")
    print("web: freecodecamp", len(items), "pages")
    # Bus pass: static front end plus a note on every page
    bp = out / "bus-pass"
    shutil.copytree(BUSPASS, bp, ignore=SKIP)
    for f in bp.glob("*.html"):
        t = f.read_text(encoding="utf-8", errors="replace")
        t = re.sub(r"</body>", BUSPASS_NOTE + "</body>", t, count=1, flags=re.I) if re.search(r"</body>", t, re.I) else t + BUSPASS_NOTE
        f.write_text(t, encoding="utf-8")
    print("web: bus-pass")
    patch_web(out)
    shrink_photos(out)


OFF_SITE = {"06-puff-tracker"}  # kept in the repo, excluded from the live site in .vercelignore


def live_apps() -> list[str]:
    """The numbered app folders that are on the live site."""
    return sorted(d.name for d in ROOT.iterdir() if re.match(r"\d\d-", d.name) and (d / "index.html").exists() and d.name not in OFF_SITE)


def write_sitemap() -> None:
    """sitemap.xml for the hub, every app and every showcase page (robots.txt points at it)."""
    paths = [""]
    paths += [f"{a}/" for a in live_apps()]
    for group in ("bi", "research"):
        paths += sorted(f"{group}/{d.name}/" for d in (ROOT / group).iterdir() if (d / "index.html").exists())
    urls = "".join(f"  <url><loc>{SITE}{urllib.parse.quote(p)}</loc></url>\n" for p in paths)
    (ROOT / "sitemap.xml").write_text('<?xml version="1.0" encoding="UTF-8"?>\n'
                                      f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{urls}</urlset>\n',
                                      encoding="utf-8", newline="\n")
    print("sitemap:", len(paths), "pages")


# ---------------------------------------------------------------- Share card (og.png)
def site_counts() -> dict[str, int]:
    hub = (ROOT / "index.html").read_text(encoding="utf-8")
    return {"paper": len(RESEARCH), "dashboards": len(BI),
            "case studies": len(set(re.findall(r'href="https://preempareva\.vercel\.app/work/[^"]+"', hub))),
            "apps": len(live_apps())}


def check_hub(counts: dict[str, int]) -> None:
    """The hub is hand-written: warn when its numbers no longer match what is on the site."""
    hub = (ROOT / "index.html").read_text(encoding="utf-8")
    for label, n in counts.items():
        if f"<li><b>{n}</b> {label}</li>" not in hub:
            print(f"WARNING index.html: the stats line should say {n} {label}", file=sys.stderr)
    shown = len(re.findall(r'<a class="app"[^>]*href="\d\d-', hub))
    if shown != counts["apps"]:
        print(f"WARNING index.html: {shown} app cards, but {counts['apps']} apps are on the site", file=sys.stderr)
    if f"{counts['apps']} browser apps" not in hub:
        print(f"WARNING index.html: the meta description should say {counts['apps']} browser apps", file=sys.stderr)


OG_HTML = """<!DOCTYPE html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@500&family=Instrument+Serif:ital@1&family=JetBrains+Mono:wght@500&family=Space+Grotesk:wght@600&display=block">
<style>
  html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; background: #0a0a0b; color: #f3f0e8; font-family: "Inter", "Segoe UI", sans-serif; }
  body { position: relative; background-image: radial-gradient(rgba(243,240,232,.09) 1px, transparent 1.2px), radial-gradient(700px 420px at 100% 0%, rgba(200,255,61,.10), transparent 70%);
    background-size: 26px 26px, auto; }
  .wrap { position: absolute; inset: 72px 80px; display: flex; flex-direction: column; }
  .brand { display: flex; align-items: center; gap: 14px; font: 600 30px "Space Grotesk", sans-serif; letter-spacing: -.01em; }
  .dot { width: 16px; height: 16px; border-radius: 99px; background: #c8ff3d; box-shadow: 0 0 0 7px rgba(200,255,61,.14); }
  .eyebrow { margin: 118px 0 14px; font: 500 21px "JetBrains Mono", monospace; letter-spacing: .14em; text-transform: uppercase; color: #9a9aa2; }
  .eyebrow b { color: #c8ff3d; font-weight: 500; }
  h1 { margin: 0; font: 600 104px/1 "Space Grotesk", sans-serif; letter-spacing: -.04em; }
  h1 em { font: italic 400 1.08em "Instrument Serif", Georgia, serif; color: #c8ff3d; letter-spacing: 0; }
  .stats { display: flex; gap: 14px; margin-top: auto; padding: 0; list-style: none; }
  .stats li { font: 500 21px "JetBrains Mono", monospace; text-transform: uppercase; letter-spacing: .1em; color: #9a9aa2; border: 1.5px solid #2a2a30; border-radius: 99px; padding: 12px 22px; background: #141416; }
  .stats b { color: #f3f0e8; font-weight: 500; }
  .tiles { position: absolute; top: 56px; right: 80px; display: grid; grid-template-columns: repeat(3, 84px); gap: 12px; }
  .tiles span { width: 84px; height: 84px; display: grid; place-items: center; font-size: 40px; border-radius: 22px; background: #141416; border: 1.5px solid #2a2a30; }
</style></head><body><div class="wrap">
<div class="brand"><span class="dot"></span>Preem&rsquo;s Projects</div>
<p class="eyebrow">Preem Pareva <b>/</b> Projects</p>
<h1>Everything I&rsquo;ve <em>built.</em></h1>
<ul class="stats">{stats}</ul></div>
<div class="tiles"><span>🎟️</span><span>🛡️</span><span>🏏</span><span>📈</span><span>🏎️</span><span>🌸</span></div>
</body></html>"""


def write_og(counts: dict[str, int]) -> None:
    """Renders og.png (the 1200 x 630 share card) in headless Edge or Chrome from the live counts."""
    stats = "".join(f"<li><b>{n}</b> {label}</li>" for label, n in counts.items())
    browsers = [r"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", r"C:/Program Files/Microsoft/Edge/Application/msedge.exe",
                r"C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                "/usr/bin/google-chrome", "/usr/bin/chromium"]
    exe = next((b for b in browsers if Path(b).exists()), None)
    if not exe:
        print("og.png not rendered: no Edge or Chrome found", file=sys.stderr)
        return
    import tempfile
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:
        out, src = Path(profile) / "og.png", Path(profile) / "og.html"
        src.write_text(OG_HTML.replace("{stats}", stats), encoding="utf-8")
        # Edge relaunches itself through a compatibility layer and the first process returns before the
        # screenshot is written; the flag stops that (Chrome ignores it), and the loop below waits anyway.
        try:
            subprocess.run([exe, "--headless=new", "--disable-gpu", "--no-first-run", "--edge-skip-compat-layer-relaunch", "--hide-scrollbars", f"--user-data-dir={profile}",
                            "--window-size=1200,630", "--virtual-time-budget=8000", f"--screenshot={out}", src.as_uri()],
                           capture_output=True, timeout=90)
        except subprocess.TimeoutExpired:
            print("og.png not rendered: the browser timed out", file=sys.stderr)
            return
        import time
        for _ in range(60):
            if out.exists() and out.stat().st_size > 0:
                break
            time.sleep(0.5)
        if not out.exists():
            print("og.png not rendered: the browser wrote no screenshot", file=sys.stderr)
            return
        shutil.copy2(out, ROOT / "og.png")
    print("og.png:", ", ".join(f"{n} {label}" for label, n in counts.items()))


if __name__ == "__main__":
    # The Web builds group (build_web) was taken off the hub on 25 Dec 2026; call build_web() to bring it back.
    build_bi()
    build_research()
    write_sitemap()
    counts = site_counts()
    check_hub(counts)
    if "--no-og" not in sys.argv:
        write_og(counts)
