"use client";

import { useState } from "react";
import { guideGreeting, type FaqEntry } from "./faq.data";
import styles from "./village-guide.module.css";

function GuideCharacter({ active }: { active?: string }) {
  return <div className={styles.character} aria-hidden="true">
    <div key={active} className={styles.lanternLight} />
    <img src="/village-guide/librarian.webp" width={576} height={864} loading="lazy" decoding="async" alt="" />
  </div>;
}

function DialogueBubble({ answer = [guideGreeting], link }: { answer?: string[]; link?: FaqEntry["link"] }) {
  return <div className={styles.bubble}>
    <span className={styles.speaker}>Village Guide</span>
    {answer.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
    {link && <p><a href={link.href}>{link.label}</a></p>}
  </div>;
}

function QuestionOption({ item, selected, select }: {
  item: FaqEntry;
  selected: boolean;
  select: () => void;
}) {
  const questionId = `faq-question-${item.id}`;
  const answerId = `faq-answer-${item.id}`;
  return <li>
    <button id={questionId} type="button" className={styles.question}
      aria-expanded={selected} aria-controls={`faq-guide-dialogue ${answerId}`} onClick={select}>
      <span aria-hidden="true" className={styles.arrow} />
      <span>{item.question}</span>
      <span aria-hidden="true" className={styles.indicator} />
    </button>
    <div id={answerId} className={styles.inlineAnswer} data-open={selected} inert={!selected}>
      <div className={styles.inlineClip}>
        <DialogueBubble answer={item.answer} link={item.link} />
      </div>
    </div>
  </li>;
}

export function VillageGuideFAQ({ items }: { items: FaqEntry[] }) {
  const [activeId, setActiveId] = useState<string>();
  const active = items.find(item => item.id === activeId);

  return <section id="faq" className={`shell section ${styles.section}`} aria-labelledby="faq-heading">
    <header className={styles.heading}>
      <h2 id="faq-heading">Registration FAQ</h2>
      <h3>The Village Guide</h3>
      <p>Every adventurer has questions.</p>
    </header>
    <div className={styles.scene}>
      <div className={styles.guide}>
        <GuideCharacter active={activeId} />
        <div id="faq-guide-dialogue" className={styles.desktopDialogue}><DialogueBubble answer={active?.answer} link={active?.link} /></div>
        <div className={styles.mobileWelcome}><DialogueBubble /></div>
      </div>
      <ul className={styles.questions} aria-label="Questions for the Village Guide">
        {items.map(item => <QuestionOption key={item.id} item={item} selected={item.id === activeId}
          select={() => setActiveId(current => current === item.id && matchMedia("(max-width: 800px)").matches ? undefined : item.id)} />)}
      </ul>
    </div>
    <p className={styles.announcement} role="status" aria-live="polite" aria-atomic="true">
      {active ? active.question + " " + active.answer.join(" ") : ""}
    </p>
  </section>;
}
