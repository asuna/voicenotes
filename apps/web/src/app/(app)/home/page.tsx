import { getDictionary } from '@/lib/prefs';

export const metadata = { title: 'Home' };

export default async function HomePage() {
  const dict = await getDictionary();
  return (
    <>
      <h1 className="page-title">{dict.home.title}</h1>
      <section className="hero-card" aria-labelledby="upload-cta">
        <h2 id="upload-cta" className="section-title" style={{ margin: 0 }}>
          {dict.home.uploadCta}
        </h2>
        <p>{dict.home.uploadHint}</p>
        <button type="button" className="btn btn-primary" disabled>
          {dict.home.uploadCta}
        </button>
      </section>
      <h2 className="section-title">{dict.home.recent}</h2>
      <p className="empty-state">{dict.home.empty}</p>
    </>
  );
}
