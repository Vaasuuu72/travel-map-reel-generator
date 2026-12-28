import type { Mode } from '../engine/types';
const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const paths: Record<string, React.ReactNode> = {
  flight: <path d="M21.5 12c0-.9-1-1.4-2.3-1.4h-4.9L9.6 3.5H7.7l2.2 7.1H5.6L3.9 8.4H2.4l1 3.6-1 3.6h1.5l1.7-2.2h4.3l-2.2 7.1h1.9l4.7-7.1h4.9c1.3 0 2.3-.5 2.3-1.4Z" fill="currentColor" stroke="none" />,
  car: <><path d="M3.5 16.5v-3.2c0-.8.5-1.4 1.3-1.6l1.7-.4L8.600 7.600c.3-.6.9-1 1.600-1h4.400c.6 0 1.200.3 1.600.8l2.400 3.700 1 .3c.6.2 1 .8 1 1.500v3.600h-1.700M9.400 16.500h5.200" /><circle cx="7.300" cy="16.700" r="1.900" /><circle cx="16.800" cy="16.700" r="1.900" /></>,
  train: <><rect x="6" y="3.500" width="12" height="13.500" rx="3" /><path d="M6 11h12M8.500 20.500l1.700-3.300M15.500 20.500l-1.700-3.300M9.300 14h.01M14.700 14h.01" /></>,
  ferry: <><path d="M4 13.500h16l-2.200 4.300H6.200L4 13.500ZM7 13.500v-4h9.500l1.500 4M10 9.500v-3h3.500v3" /><path d="M3 20.500c1.500 0 1.500-1 3-1s1.500 1 3 1 1.500-1 3-1 1.500 1 3 1 1.500-1 3-1 1.500 1 3 1" /></>,
  play: <path d="M8 5.200v13.600L19 12 8 5.200Z" fill="currentColor" stroke="none" />, pause: <path d="M8 5.500v13M16 5.500v13" strokeWidth={3} />, replay: <path d="M4.500 12a7.500 7.500 0 1 0 2.600-5.700M7.500 2.800v3.800h-3.800" />,
  close: <path d="M6 6l12 12M18 6 6 18" />, grip: <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" strokeWidth={2.4} />, down: <path d="M12 4v11M7.500 11l4.500 4.500 4.500-4.500M5 20h14" />,
};
export const Icon = ({ n, size = 20 }: { n: Mode | 'play' | 'pause' | 'replay' | 'close' | 'grip' | 'down'; size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden {...P}>{paths[n]}</svg>;
