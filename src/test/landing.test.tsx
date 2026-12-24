import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import Landing from '@/pages/Landing';
import { TimeField } from '@/components/landing/TimeField';
import * as platform from '@/utils/nativePlatform';

function AuthDestination() {
  const { state } = useLocation();
  return <p>{state?.signup ? 'signup' : 'login'}</p>;
}

function openLanding() {
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/auth" element={<AuthDestination />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Public landing page', () => {
  it('reveals Passage once by default and lets visitors replay it', () => {
    vi.stubGlobal('CSS', { ...window.CSS, supports: () => true });
    openLanding();
    const replay = screen.getByRole('button', { name: 'Replay Passage animation' });
    const image = replay.querySelector('img')!;
    expect(image.src).toContain('passage.png');
    Object.defineProperty(image, 'naturalWidth', { value: 1536 });
    vi.spyOn(performance, 'now').mockReturnValue(0);
    const frames = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
    fireEvent.load(image);
    expect(image.style.maskImage).toContain('linear-gradient');
    act(() => frames.mock.calls[0][0](620));
    expect(image.style.maskImage).toBe('');
    expect(frames).toHaveBeenCalledTimes(1);
    fireEvent.click(replay);
    expect(frames).toHaveBeenCalledTimes(2);
  });

  it('shows the finished Passage image without replay for reduced motion', () => {
    vi.stubGlobal('CSS', { ...window.CSS, supports: () => true });
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    vi.spyOn(window, 'matchMedia').mockReturnValue({ ...media, matches: true });
    openLanding();
    expect(screen.queryByRole('button', { name: 'Replay Passage animation' })).toBeNull();
    expect(document.querySelector('.lp-passage img')).toHaveAttribute('src', expect.stringContaining('passage.png'));
  });

  it('switches the desktop and phone previews together without touching the task store', () => {
    openLanding();
    const preview = within(screen.getByRole('region', { name: 'Explore Spacetime views' }));
    expect(preview.getByRole('button', { name: 'Week' })).toHaveAttribute('aria-current', 'page');
    for (const [name, phone] of [['Day', 'phone'], ['Focus', 'onfocus'], ['Space', 'mspace'], ['Month', 'mmonth'], ['Week', 'mweek']]) {
      const button = preview.getByRole('button', { name });
      fireEvent.click(button);
      expect(button).toHaveAttribute('aria-current', 'page');
      const img = preview.getByRole('img');
      expect(img).toHaveAttribute('src', '/landing/' + name.toLowerCase() + '.webp');
      expect(img.previousElementSibling).toHaveAttribute('srcset', '/landing/' + phone + '.webp');
    }
  });

  it('shows both prices without requiring a choice and keeps sign-in separate', () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-03-01T07:59:59Z'));
    openLanding();
    expect(screen.getByText('Founding member pricing')).toBeVisible();
    expect(screen.getByText(/February 28, 2027/)).toBeVisible();
    expect(screen.getByText('$5 from March 1')).toBeVisible();
    expect(screen.getByText('$39 from March 1')).toBeVisible();
    const prices = within(screen.getByRole('group', { name: 'Pricing after the trial' }));
    expect(prices.getByText('$3 / month')).toBeVisible();
    expect(prices.getByText('$24 / year')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Monthly/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Start free trial' }));
    expect(screen.getByText('signup')).toBeInTheDocument();
    cleanup();
    openLanding();
    fireEvent.click(screen.getByRole('link', { name: 'Sign in' }));
    expect(screen.getByText('login')).toBeInTheDocument();
  });

  it('removes founding copy at midnight Pacific on a resumed page', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-02-28T10:00:00Z'));
    openLanding();
    expect(screen.getByText('Founding member pricing')).toBeVisible();
    now.mockReturnValue(Date.parse('2027-03-01T08:00:00Z'));
    fireEvent.focus(window);
    expect(screen.queryByText('Founding member pricing')).toBeNull();
    expect(screen.getByRole('group', { name: 'Pricing after the trial' })).toHaveTextContent('$5 / monthYearly $39 / year');
  });

  it.each([undefined, '  ', 'https://example.org'])('keeps web signup available when the TestFlight code is absent or invalid (%s)', code => {
    vi.stubEnv('VITE_IOS_TESTFLIGHT_CODE', code);
    openLanding();
    expect(document.querySelector('a[href*="testflight.apple.com"]')).toBeNull();
    expect(screen.getByText(/closed to new testers/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try Spacetime' }));
    expect(screen.getByText('signup')).toBeInTheDocument();
  });

  it('uses the configured Apple invitation in both web placements when enabled', () => {
    vi.stubEnv('VITE_IOS_TESTFLIGHT_CODE', '  AbCd1234  ');
    openLanding();
    const links = screen.getAllByRole('link', { name: 'iPhone beta' });
    expect(links).toHaveLength(2);
    for (const link of links) expect(link).toHaveAttribute('href', 'https://testflight.apple.com/join/AbCd1234');
    expect(screen.queryByText(/closed to new testers/i)).toBeNull();
  });

  it('omits external download links in the native shell', () => {
    vi.stubEnv('VITE_IOS_TESTFLIGHT_CODE', 'AbCd1234');
    vi.spyOn(platform, 'isNativePlatform').mockReturnValue(true);
    openLanding();
    expect(screen.queryByText('Download for Mac')).not.toBeInTheDocument();
    expect(screen.queryByText('iPhone beta')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try Spacetime' }));
    expect(screen.getByText('signup')).toBeInTheDocument();
  });

  it('keeps the selected walkthrough step until the visitor changes it and supports pause and replay', () => {
    vi.stubGlobal('IntersectionObserver', class {
      observe() {}
      disconnect() {}
    });
    openLanding();
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));
    fireEvent.click(screen.getByLabelText('Pause Schedule demo'));
    fireEvent.click(screen.getByLabelText('Play Schedule demo'));
    // React listens to the prefixed event in jsdom, which lacks AnimationEvent.
    const eventName = 'AnimationEvent' in window ? 'animationend' : 'webkitAnimationEnd';
    fireEvent(screen.getByLabelText('Pause Schedule demo').previousElementSibling!, new Event(eventName, { bubbles: true }));
    fireEvent.click(screen.getByLabelText('Replay Schedule demo'));
    expect(screen.getByLabelText('Pause Schedule demo')).toBeInTheDocument();
    expect(screen.getByText('Schedule').closest('button')).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('Time field', () => {
  it('moves forward once, then rests at the sample week’s current time', () => {
    let tick: FrameRequestCallback;
    vi.spyOn(performance, 'now').mockReturnValue(0);
    const frames = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
      tick = cb;
      return 1;
    });
    render(<TimeField />);
    const marker = screen.getByRole('slider');
    expect(marker).toHaveAttribute('aria-valuetext', '08:30');
    act(() => tick(2400));
    expect(marker).toHaveAttribute('aria-valuetext', '09:40');
    frames.mockClear();
    act(() => tick(4800));
    expect(marker).toHaveAttribute('aria-valuetext', '10:50');
    expect(frames).not.toHaveBeenCalled();
  });

  it('skips autoplay for reduced motion but still allows scrubbing', () => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    vi.spyOn(window, 'matchMedia').mockReturnValue({ ...media, matches: true });
    const frames = vi.spyOn(window, 'requestAnimationFrame');
    render(<TimeField />);
    const marker = screen.getByRole('slider');
    expect(frames).not.toHaveBeenCalled();
    expect(marker).toHaveAttribute('aria-valuetext', '10:50');
    fireEvent.change(marker, { target: { value: '780' } });
    expect(marker).toHaveAttribute('aria-valuetext', '13:00');
  });
});

it('restores the heading and makes both optional weeks visible on beta entry', () => {
  const scroll=vi.fn();
  vi.stubGlobal('scrollTo', scroll);
  vi.stubEnv('VITE_IOS_TESTFLIGHT_CODE','AbCd1234');
  const page=(beta:boolean)=><MemoryRouter><Landing beta={beta}/></MemoryRouter>;
  const ui=render(page(false));
  expect(scroll).not.toHaveBeenCalled();
  ui.rerender(page(true));
  expect(scroll).toHaveBeenCalledWith({top:0,left:0,behavior:'instant'});
  expect(screen.getByRole('heading',{level:1})).toHaveFocus();
  expect(screen.getByText(/signup questionnaire/)).toHaveTextContent(/7 extra days.*7 more.*day 12.*optional/);
  expect(screen.getByText('Try it free for 7 days.')).toBeVisible();
  expect(screen.getByRole('link',{name:'Sign in with the same account'})).toHaveAttribute('href','/auth');
});
