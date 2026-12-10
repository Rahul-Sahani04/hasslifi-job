% Sample resume template (anonymised example).
% Replace the placeholder name, contacts, and entries below with your own
% details. The \employer, \project, \techstack, and \education commands are
% the skeleton the extension's tailor prompt emits.
\documentclass[a4paper,10pt]{article}
\usepackage{fullpage}
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage[hidelinks]{hyperref}
\usepackage[left=1cm, right=0.7cm, top=0.8cm, bottom=0.6cm]{geometry}
\usepackage{enumitem}
\input{glyphtounicode}
\pdfgentounicode=1
\pagenumbering{gobble}
\raggedright

\newcommand{\lineunder}{\vspace*{-8pt} \\ \hspace*{-18pt} \hrulefill \\}
\newcommand{\header}[1]{\hspace*{-18pt}\vspace*{7pt} \textsc{#1}\vspace*{-6pt} \lineunder\vspace{0.5mm}}
\newcommand{\contacts}[3]{~ \href{#1}{\raisebox{-0.2\height}{\fontsize{10}{2}\selectfont \underline{\strut{#3}}}} ~}
\newcommand{\name}[1]{{\Huge \scshape \textbf{#1}}\\ \vspace*{1pt}}
\newcommand{\employer}[5]{\textbf{#1}\textbf{ | #2} \hfill {#3} - {#4}\\
    \vspace{0.5mm}
    \begin{itemize}[leftmargin=0.7cm, itemsep=-2pt, topsep=0pt]{#5}\end{itemize}}
\newcommand{\education}[4]{\textbf{#1}\hfill {#2}\\ {#3} \hfill {#4}\\}
\newcommand{\project}[3]{{\textbf{#1}}\textbf{ | {\normalfont\itshape #2}}\\
    \vspace{0.5mm}
    \begin{itemize}[leftmargin=0.7cm, itemsep=-2pt, topsep=0pt]{#3}\end{itemize}}
\newcommand{\techstack}[2]{\textbf{#1} & {#2} \\}

\begin{document}
\vspace*{-22pt}
\begin{center}
\name{Full Name}
\begin{center}
\contacts{mailto:email@example.com}{}{email@example.com}
\contacts{https://www.linkedin.com/in/username}{}{linkedin.com/in/username}
\contacts{https://github.com/username}{}{github.com/username}
\contacts{https://example.com}{}{example.com}
\contacts{tel:+1-555-010-0000}{}{+1-555-010-0000}
\contacts{}{}{City, Country}
\vspace{-5pt}
\end{center}
\end{center}

\header{Summary}
Software engineer with experience building production web applications, REST APIs, and microservice backends. Replace this paragraph with a short summary grounded only in your own experience.

\header{Experience}
\employer{Example Company}{Job Title}{Start Month Year}{End Month Year}
{
\item Describe a concrete accomplishment, the technologies you used, and its measured impact
\item Describe scope and ownership: features led, systems owned, collaborators
}
\employer{Example Company}{Earlier Job Title}{Start Month Year}{End Month Year}
{
\item Describe a concrete accomplishment and the technologies you used
\item Describe another measurable result, such as a latency or cost reduction
}

\header{Projects}
\project{Example Project}{Primary tools and technologies}
{
\item What the project does and who it is for
\item A notable technical decision or result
}
\project{Another Example Project}{Primary tools and technologies}
{
\item What the project does and who it is for
\item A notable technical decision or result
}

\header{Technical Skills}
\begin{tabular}{p{3.0cm}p{15.2cm}}
\techstack{Languages}{JavaScript, TypeScript, Python, Java, SQL, HTML5, CSS3}
\techstack{Frontend}{React, Next.js, Tailwind CSS, Vite}
\techstack{Backend}{Node.js, Express.js, FastAPI, REST APIs, JWT}
\techstack{Data}{PostgreSQL, MongoDB, MySQL, Redis}
\techstack{DevOps}{Docker, GitHub Actions, Git}
\end{tabular}

\header{Education}
\education{Example University}{City, Country}{Degree, Field of Study}{Start Year - End Year}

\header{Certifications \& Achievements}
\begin{itemize}[leftmargin=*, itemsep=-1pt, topsep=0pt]
\item Example certification or achievement (year)
\end{itemize}
\end{document}
