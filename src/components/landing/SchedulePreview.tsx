import { useState } from 'react';
import { ImagePreview } from './ImagePreview';
import { useScheduleMotion, useViewDot } from '@/hooks/useScheduleMotion';

const views = [
  { name: 'Focus', phone: 'onfocus', alt: '“Cut surf documentary”, with 40 minutes remaining' },
  { name: 'Day', phone: 'phone', alt: 'Wednesday split into morning and afternoon, with “Cut surf documentary” at 10 am' },
  { name: 'Week', phone: 'mweek', alt: 'The week of December 7, with “Cut surf documentary” in progress on Wednesday' },
  { name: 'Month', phone: 'mmonth', alt: 'December calendar with Wednesday’s tasks' },
  { name: 'Space', phone: 'mspace', alt: 'Unscheduled tasks with their estimated durations' },
];

export function SchedulePreview() {
  const [active, setActive] = useState(2);
  const current = views[active];
  const motion = useScheduleMotion(current.name.toLowerCase(), 'view');
  const tabs = useViewDot(active);
  const src = `/landing/${current.name.toLowerCase()}.webp`;

  return (
    <section className="lp-preview" aria-label="Explore Spacetime views">
      <div className="lp-toolbar">
        <div className="lp-window-dots" aria-hidden="true"><i /><i /><i /></div>
        <div className="lp-views" ref={tabs} role="group" aria-label="Schedule views">
          {views.map((view, i) => (
            <button key={view.name} aria-current={i === active ? 'page' : undefined} onClick={() => setActive(i)}>
              {view.name}{i === active && <i className="view-dot" />}
            </button>
          ))}
        </div>
        <ImagePreview name={current.name} src={src} alt={current.alt} />
      </div>
      <div ref={motion} className="lp-shot" data-view={current.name}>
        <picture>
          <source media="(max-width: 700px)" srcSet={`/landing/${current.phone}.webp`} />
          <img src={src} width="1320" height="804" alt={current.alt} />
        </picture>
      </div>
    </section>
  );
}
