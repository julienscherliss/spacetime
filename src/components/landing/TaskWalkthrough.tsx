import { useEffect, useRef, useState } from 'react';
import { Check, MousePointer2, Pause, Play, Plus, RotateCcw } from 'lucide-react';
import { motionAllowed } from '@/hooks/useScheduleMotion';
import { SegmentedProgressRing } from '@/components/SegmentedProgressRing';

const task = 'Edit Iceland photos';
const nextTask = 'Coffee with Maya';
const duration = 45;
const input = `${task} for ${duration}m`;
const steps = [
  { name: 'Capture', text: `Type “${input}” in Space. Spacetime saves the task and how long it’ll take.` },
  { name: 'Schedule', text: 'Drag the task from Space onto Wednesday’s schedule. There’s just enough time before coffee with Maya.' },
  { name: 'Focus', text: 'Work on one thing at a time. Click Complete when you’re done, and see what’s next.' },
];

function Capture() {
  return (
    <div className="lp-capture">
      <strong>Space</strong>
      <div><Plus size={18} /><span>{input}</span></div>
      <div>{task} <small>{duration}m</small></div>
      <div>Book pottery class <small>15m</small></div>
      <div>Send invoice <small>15m</small></div>
    </div>
  );
}

function Pointer() {
  return <MousePointer2 className="lp-pointer" size={23} fill="var(--ink)" stroke="var(--paper)" strokeWidth={1.4} />;
}

function Schedule() {
  return (
    <div className="lp-schedule">
      <div className="lp-inbox">
        <strong>Space</strong>
        <div className="lp-queue">
          <div>Book pottery class <small>15m</small></div>
          <div>Send invoice <small>15m</small></div>
        </div>
      </div>
      <div className="lp-timeline">
        <strong>Wednesday</strong>
        <div className="lp-hour"><small>14</small></div>
        <div className="lp-hour"><small>15</small><div className="lp-coffee">{nextTask}</div></div>
        <div className="lp-hour"><small>16</small></div>
      </div>
      <div className="lp-task">
        {task}
        <small className="lp-duration">{duration}m</small>
        <small className="lp-clock">14:15 – 15:00</small>
        <Pointer />
      </div>
    </div>
  );
}

function FocusTask({ title, minutes }: { title: string; minutes: number }) {
  const progress = 1 - minutes / duration;
  return (
    <div className="lp-focus-task">
      <div className="lp-dial">
        <SegmentedProgressRing size={150} barWidth={1.5} barLength={10} progress={progress} />
        <i style={{ transform: `rotate(${progress * 360}deg)` }} />
        <span>{minutes}<small>m</small></span>
      </div>
      <strong>{title}</strong>
    </div>
  );
}

function Focus() {
  return (
    <div className="lp-focus">
      <FocusTask title={task} minutes={1} />
      <FocusTask title={nextTask} minutes={duration} />
      <div className="lp-focus-actions">
        <span>Complete <Check size={15} /><Pointer /></span><span>Continue later</span><span>+15m</span>
      </div>
    </div>
  );
}

const Scenes = [Capture, Schedule, Focus];

export function TaskWalkthrough() {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [visible, setVisible] = useState(false);
  const [finished, setFinished] = useState(false);
  const [run, setRun] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const Scene = Scenes[step];

  useEffect(() => {
    if (!motionAllowed() || typeof IntersectionObserver === 'undefined') {
      setFinished(true);
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry.intersectionRatio >= 0.45);
    }, { threshold: 0.45 });
    observer.observe(stage.current!);
    return () => observer.disconnect();
  }, []);

  function start(i: number) {
    setStep(i);
    setRun(n => n + 1);
    setPlaying(true);
    setFinished(!motionAllowed());
  }

  return (
    <section className="lp-section lp-walk" id="how" tabIndex={-1}>
      <div>
        <h2>How it works</h2>
        <div className="lp-steps">
          {steps.map(({ name, text }, i) => (
            <button key={name} aria-expanded={step === i} onClick={() => start(i)}>
              <span>{name}</span>
              {step === i && <span className="lp-description">{text}</span>}
            </button>
          ))}
        </div>
      </div>
      <div className="lp-stage" ref={stage}>
        <div key={run} aria-hidden="true" className="lp-scene"
          style={{ animationPlayState: playing && visible ? 'running' : 'paused' }}
          onAnimationEnd={e => { if (e.target === e.currentTarget) setFinished(true); }}>
          <Scene />
        </div>
        <button aria-label={`${finished ? 'Replay' : playing ? 'Pause' : 'Play'} ${steps[step].name} demo`}
          onClick={() => finished ? start(step) : setPlaying(p => !p)}>
          {finished ? <RotateCcw /> : playing ? <Pause /> : <Play />}
        </button>
      </div>
    </section>
  );
}
