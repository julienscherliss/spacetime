import { GoalsModule } from './GoalsModule';

export function TagGoalEditor({ tag }: { tag: string }) {
  return (
    <div className="mb-6">
      <h3 className="mb-2 text-[10px] font-mono tracking-wide text-foreground/70">GOALS &amp; LIMITS</h3>
      <GoalsModule tag={tag} />
    </div>
  );
}
