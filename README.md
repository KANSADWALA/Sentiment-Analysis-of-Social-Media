# 📱 Sentiment Analysis of Social Media

## 📋 Overview
A comprehensive desktop application for collecting, analyzing, and visualizing social media data from X(Twitter) and Instagram platforms. 

This application helps users collect social media data, analyze sentiment, process text, detect trends, and create beautiful visualizations. The tool provides valuable insights for marketers, researchers, and social media analysts.

## 📝 Research paper

<ul>
<li><a href="https://drive.google.com/file/d/11CeS6iAjR17O_SKafywrk13qGHYopw_3/view?usp=sharing">Research_Paper</a></li>
<ul>
<Li><strong>Authors:</strong> Shubham Kansadwala, Raj Solanki, Nairutya Taklikar, Romish Yadav, Prof. Swati Uparkar</Li>
<Li><strong>Publication:</strong> International Journal of Scientific Research and Engineering Development 
[IJSRED__Volume-8__S.No.422]</Li>
</ul>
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
  <li><strong>Multi-platform Social Media Data Collection: </strong>Gather posts from X(Twitter), Instagram using APIs, or import a JSON or CSV export from any platform (Facebook, YouTube, Reddit, TikTok, LinkedIn and others). The text, user, date and likes are found by their field names; if no text is found, name that column <code>text</code>.</li>
  <li><strong>Text Processing & Cleaning: </strong>Remove noise, extract hashtags, and normalize social media text.</li>
  <li><strong>Advanced Sentiment Analysis: </strong>Using an XLM-RoBERTa transformer model trained on tweets. It was tested in English, Spanish, French, German, Italian, Portuguese, Hindi and Arabic.</li>
  <li><strong>Trend Analysis: </strong>Track hashtag popularity, sentiment distribution, and engagement metrics.</li>
  <li><strong>Dynamic Visualizations: </strong>Sentiment Charts & Hashtag Charts using Chart.js.
      <ul>
      <li>Integration with Power BI for professional, interactive dashboards.</li>
      </ul>
</li>
  <li><strong>Desktop Application: </strong>Works on Windows.</li>
</ul>

## 🛠️ Technology Stack

### 💻 Frontend (User Interface)

<ul>
<li><strong>HTML/CSS: </strong>For building the structure and styling of the application UI (tabs, panels, buttons).</li>

<li><strong>JavaScript (Vanilla JS + Chart.js): </strong>For interactivity, DOM manipulation, event handling, and drawing dynamic charts.</li>

<li><strong>Electron.js: </strong>To package everything into a Desktop Application (cross-platform: Windows, Mac, Linux).</li>
</ul>


### 🧠 Backend (Server & Processing)

<ul>

<li><strong>Python: </strong>For backend programming: handling API calls, data cleaning, sentiment analysis, and trend detection.</li>

<li><strong>Flask: </strong>Lightweight Python web framework to expose REST APIs for the frontend.</li>

<li><strong>MySQL, PostgreSQL, SQL Server, SQLite or MongoDB: </strong>Storing the results, and importing posts from your own tables</li>

</ul>

### 🔬 Data Collection & Analysis

<ul>

<li><strong>Tweepy + X Internal API: </strong>To collect Tweets from X(Twitter) based on username.</li>

<li><strong>Instaloader + Instagram Internal API: </strong>For collecting Instagram posts based on hashtags or post URLs.</li>

<li><strong>Hugging Face Transformers: </strong>To use XLM-RoBERTa-based sentiment analysis models for text classification.</li>

<li><strong>Pandas: </strong>For easy handling of social media data in DataFrames.</li>

</ul>

### 📦 Other Utilities


<ul>

<li><strong>Electron-Store: </strong>To store small settings/configurations locally on the user's machine (like export folder path).</li>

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
Quick dashboard check: `node tests/test_dashboard.cjs`

To build the Windows installer, run `npm run build`; the result is in `dist`. It includes Python, so other PCs
do not need it installed. The installed app reads `.env` from `Documents\SocialMediaSentimentAnalyzer`.
