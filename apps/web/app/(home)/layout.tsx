import { GeistSerif } from 'geist/font/serif';
import type { Viewport } from 'next';
import './landing.css';

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#FBFAF7' },
    { media: '(prefers-color-scheme: dark)', color: '#0C0B0D' },
  ],
};

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <div className={`os-landing ${GeistSerif.variable} relative flex flex-1 flex-col`}>
      {children}
    </div>
  );
}
