# 📱 Sentiment Analysis of Social Media

## 📋 Overview
A desktop application that finds out how people feel in social media posts. It works with posts from any platform, in many languages.

Add posts from a file, a database, X (Twitter) or Instagram, and the app shows whether they are positive, neutral or negative, with graphs, hashtags and reports. It is made for marketers, researchers, and social media analysts.

## 📝 Research paper

<ul>
<li><a href="https://drive.google.com/file/d/11CeS6iAjR17O_SKafywrk13qGHYopw_3/view?usp=sharing">Research_Paper</a>
<ul>
<Li><strong>Authors:</strong> Shubham Kansadwala, Raj Solanki, Nairutya Taklikar, Romish Yadav, Prof. Swati Uparkar</Li>
<Li><strong>Publication:</strong> International Journal of Scientific Research and Engineering Development 
[IJSRED__Volume-8__S.No.422]</Li>
</ul>
</li>
</ul>

<!--<ol>
<li><a href="https://drive.google.com/file/d/1bd0Dn47DzX5muSoovDZhfCBq1Unc7IUp/view?usp=sharing">Project_Report (Black Book)</a></li>

<li><a href="https://drive.google.com/file/d/11CeS6iAjR17O_SKafywrk13qGHYopw_3/view?usp=sharing">Research_Paper</a></li>
<ul>
<Li><strong>Authors:</strong> Shubham Kansadwala, Raj Solanki, Nairutya Taklikar, Romish Yadav, Prof. Swati Uparkar</Li>
<Li><strong>Publication:</strong> International Journal of Scientific Research & Engineering Development 
[IJSRED__Volume-8__S.No.422]</Li>
</ul>
</ol>-->


## 🏆 Achievement & Certification

<ul>
<li>Secured <a href="https://drive.google.com/file/d/1gYlOzQzmTQX_5tiz3SPJZLknrJ9MVplf/view">2<sup>nd</sup> Runner-up</a> in B.Tech Final Year Project Exhibition Competition.</li>
<li>Received <a href="https://drive.google.com/file/d/1ubRFgDDfCkpMw8GmjJfY9KusFjHraqjW/view">Certificate of Appreciation</a> from AICTE IDEA Lab.</li>
</ul>

## 🌟 Features

<ul>
  <li><strong>Multi-platform Social Media Data Collection: </strong>Search X (Twitter) and Instagram live, import a JSON or CSV export from any platform (Facebook, YouTube, Reddit, TikTok, LinkedIn and others), or read posts from your own database. The text, user, date and likes are found by their field names; if no text is found, name that column <code>text</code>.</li>
  <li><strong>Text Processing & Cleaning: </strong>Remove noise, extract hashtags, and normalize social media text.</li>
  <li><strong>Advanced Sentiment Analysis: </strong>Using an XLM-RoBERTa transformer model trained on tweets. On 8,967 hand-labelled tweets in English, Spanish, French, German, Italian, Portuguese, Hindi and Arabic it is right for 66.7%.</li>
  <li><strong>GPU support: </strong>Finds and tests the graphics card, then asks before using it.</li>
  <li><strong>Your own database: </strong>Saves results to MySQL, MariaDB, PostgreSQL, SQL Server, SQLite or MongoDB.</li>
  <li><strong>Trend Analysis: </strong>Track hashtag popularity, sentiment distribution, and engagement metrics.</li>
  <li><strong>Dynamic Visualizations: </strong>11 graphs using Chart.js: sentiment over time, by platform, hour, hashtag, word and user, and more. Save them as a PDF report or as images.
      <ul>
      <li>Integration with Power BI for professional, interactive dashboards.</li>
      </ul>
</li>
  <li><strong>Desktop Application: </strong>Works on Windows.</li>
</ul>

## 🛠️ Technology Stack

### 💻 Frontend (User Interface)

<ul>
<li><strong>HTML/CSS: </strong>For building the structure and styling of the application UI (steps, forms, buttons).</li>

<li><strong>JavaScript (Vanilla JS + Chart.js): </strong>For interactivity, DOM manipulation, event handling, and drawing dynamic charts.</li>

<li><strong>Electron.js: </strong>To package everything into a desktop application for Windows.</li>
</ul>


### 🧠 Backend (Server & Processing)

<ul>

<li><strong>Python: </strong>For backend programming: handling API calls, data cleaning, sentiment analysis, and trend detection.</li>

<li><strong>Flask: </strong>Lightweight Python web framework to expose REST APIs for the frontend.</li>

<li><strong>MySQL, PostgreSQL, SQL Server, SQLite or MongoDB: </strong>Storing the results, and importing posts from your own tables</li>

</ul>

### 🔬 Data Collection & Analysis

<ul>

<li><strong>Tweepy + X API: </strong>To collect tweets from X (Twitter) by hashtag or username.</li>

<li><strong>Instaloader + Instagram Internal API: </strong>For collecting Instagram posts based on hashtags or post URLs.</li>

<li><strong>Hugging Face Transformers: </strong>To use XLM-RoBERTa-based sentiment analysis models for text classification.</li>

<li><strong>Pandas: </strong>For counting hashtags and their likes, retweets and replies.</li>

</ul>

### 📦 Other Utilities


<ul>

<li><strong>Electron-Store: </strong>To store settings on the user's computer, such as the export folder and the encrypted database and Power BI logins.</li>

<li><strong>Node.js (indirectly via Electron): </strong>For managing desktop app behaviors like opening file dialogs, starting the backend server.</li>

</ul>

## 🚀 Setup

Requires Python 3.10+ and Node.js. A database is optional.

```
conda activate cuda
pip install -r requirements.txt
npm install
copy .env.example .env
npm start
```

`cuda` is the name of the conda environment; any Python 3.10+ environment works. Activate it before `npm start`,
because the app uses the active Python. An NVIDIA GPU is used when PyTorch supports it.

The app has two steps, and two tabs you only need sometimes:

1. **Add posts**: from a file, a database, Twitter or Instagram. The analysis starts by itself.
2. **Results**: the summary, the graphs, your Power BI report, and saving as PDF, images or to a database.

**Activity log** shows what the app did. **Settings** connects your own services. Everything there is optional:

- **Save results to a database**: MySQL or MariaDB, PostgreSQL, SQL Server, SQLite or MongoDB. The app makes one table, `sentiment_analysis`, and can create a missing database.
- **Power BI**: the five IDs of your own report (it needs an Azure app with access to the workspace).

To import posts from a database, choose a table and, if needed, the column with the text. The data is only read.

Passwords and IDs entered in the app are encrypted for your Windows account. SQL Server needs Microsoft's ODBC Driver 17 or 18.
The values in `.env` also work: with `DB_PASSWORD` set there, the app connects to that MySQL database when it starts.

The first start downloads the sentiment model (about 1.1 GB), so the server takes a few minutes to connect.

At the first start the app looks for the best graphics card (NVIDIA, AMD or Intel, with at least 2 GB of its own memory) and tests it with the real model. If it passes, the app asks whether to switch to the GPU or stay on the CPU. The answer is remembered; click the device name at the bottom of the window to change it. If the GPU stops working, the app continues on the CPU.

Quick backend check: `python tests/test_backend.py`
Quick database check: `python tests/test_databases.py`
Quick graph check: `node tests/test_dashboard.cjs`
Quick import check: `node tests/test_importer.cjs`

### Where things are

| Folder or file | What it does |
|---|---|
| `main.js` | Starts the window and the Python server |
| `src/` | The app's pages: `render.js` (steps, results), `connections.js` (databases, Power BI), `dashboard.cjs` (graphs), `importer.cjs` (reading files) |
| `flask_server.py` | The local server that the app talks to |
| `backend/` | Sentiment model, GPU check, databases, X and Instagram, hashtags |
| `tests/` | Checks for all of the above |

To build the Windows installer, run `npm run build`; the result is in `dist`. It includes Python, so other PCs
do not need it installed. The installed app reads `.env` from `Documents\SocialMediaSentimentAnalyzer`.
