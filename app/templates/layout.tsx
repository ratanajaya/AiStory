import { Brand } from '@/app/_components/Brand';

export default function TemplateLayout({ children }: { children: React.ReactNode }) {
  return <main className="studio">
    <header className="masthead"><Brand /></header>
    <div className="studio-content">{children}</div>
  </main>;
}
