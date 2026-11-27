import Link from 'next/link';
import SiteHeader from '@/components/SiteHeader';
import HeroVinyl from '@/components/HeroVinyl';
import BeatGrid from '@/components/BeatGrid';
import { adminDb } from '@/lib/db';
import { COLLABORATORS } from '@/lib/collaborators';
import { isDistributionEnabled } from '@/lib/distribution-flag';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const distributionEnabled = isDistributionEnabled();
  let latest: any = null;
  let latestError = false;
  try {
    const db = adminDb();
    const { data, error } = await db
      .from('beats')
      .select('id,title,slug,cover_url,preview_url,published,created_at')
      .eq('published', true)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    latest = data || null;
  } catch (error) {
    latestError = true;
    console.error('HER9AL HOME BEAT ERROR:', error);
  }

  return (
    <main>
      <SiteHeader />
      <section className="hero">
        <div className="eyebrow">OFFICIAL PRODUCER STORE</div>
        <h1>BEATS THAT <span>HIT DIFFERENT.</span></h1>
        <p>Original HER9AL beats, clean licensing, private masters and instant re-downloads from your account.</p>
        <div className="cta">
          <Link href="/beats" className="primary">Explore beats</Link>
          <a href="https://www.youtube.com/@her9almusic" className="secondary" target="_blank">YouTube</a>
        </div>
        {latestError && <p className="error-box" role="alert">Beats could not be loaded. Please try again later.</p>}
        <HeroVinyl
          title={latest?.title || 'HER9AL // LATEST'}
          cover={latest?.cover_url || '/her9al-logo.jpg'}
          previewUrl={latest?.preview_url || null}
          beatHref={latest?.slug ? `/beats/${latest.slug}` : null}
          beatId={latest?.id || null}
        />
      </section>
      <section className="section">
        <div className="section-head"><div><span>FEATURED</span><h2>Latest drops</h2></div><Link href="/beats">View all</Link></div>
        <BeatGrid compact />
      </section>
      {distributionEnabled && <section className="section dist-tight">
        <div className="section-head"><div><span>NEW · DISTRIBUTION</span><h2>Your music, on more stages.</h2><p className="subcopy">Submit your music for distribution with artwork, metadata and review tracking in one place.</p></div><Link href="/distribution" className="secondary small">Open Distribution Room</Link></div>
        <div className="panel dist-promo">
          <div><h3>Built for independent artists.</h3><p>Create your artist profile, upload release-ready tracks and follow every status update. Store delivery is prepared manually through a licensed distributor; submission never guarantees placement.</p></div>
          <div className="cta"><Link href="/distribution/studio" className="primary">Start a release</Link><Link href="/distribution" className="secondary">Learn more</Link></div>
        </div>
      </section>}
      <section id="rappers" className="rappers-section">
        <div className="rappers-head">
          <span>COLLABORATIONS</span>
          <h2>Rappers I worked with.</h2>
          <p>This section is reserved for real artists and rappers you have worked with — credits, releases and links in one place.</p>
        </div>
        {COLLABORATORS.length ? (
          <div className="rappers-grid">
            {COLLABORATORS.map((artist) => {
              const card = <>
                <img src={artist.image || '/her9al-logo.jpg'} alt={artist.name} />
                <div><strong>{artist.name}</strong><span>{artist.note || 'HER9AL collaboration'}</span></div>
              </>;
              return artist.link ? <a className="rapper-card" href={artist.link} target="_blank" rel="noreferrer" key={artist.name}>{card}</a> : <div className="rapper-card" key={artist.name}>{card}</div>;
            })}
          </div>
        ) : (
          <div className="rappers-empty">Your collaboration cards will appear here when you add the rappers you worked with.</div>
        )}
      </section>
      <footer>© 2026 HER9AL. All rights reserved.</footer>
    </main>
  );
}
