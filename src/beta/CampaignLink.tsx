import { useState } from 'react';

const fields = ['Source', 'Medium', 'Campaign', 'Content'];
const keys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'];
const example = ['youtube', 'organic', 'routines', 'studio'];

export function CampaignLink({ demo }: { demo: boolean }) {
  const [codes, setCodes] = useState(['', '', '', '']);
  const [status, setStatus] = useState('');
  const valid = codes.every((value, index) =>
    (index === 3 && !value) || /^[a-z0-9_-]{1,48}$/.test(value));
  const url = new URL('/beta', demo ? 'https://example.org' : 'https://launchspacetime.com');
  codes.forEach((value, i) => { if (value) url.searchParams.set(keys[i], value); });

  return <details className="beta-link">
    <summary>Create a campaign link</summary>
    <p>Use short labels with letters, numbers, underscores or hyphens. Keep personal details out of links.</p>
    <div>{fields.map((field, i) => <label key={field}>{field}{i === 3 && ' (optional)'}
      <input placeholder={example[i]} maxLength={48} value={codes[i]} onChange={event => {
        const value = event.target.value.trim().toLowerCase();
        setCodes(codes.map((code, index) => index === i ? value : code));
        setStatus('');
      }}/>
    </label>)}</div>
    {valid && <>
      <p>{demo && 'Example only · '}{url.href}</p>
      <button onClick={async () => {
        try {
          await navigator.clipboard.writeText(url.href);
          setStatus('Copied');
        } catch { setStatus('Select the link above to copy it.'); }
      }}>Copy link</button> <span role="status">{status}</span>
    </>}
  </details>;
}
