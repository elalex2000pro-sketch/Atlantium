import { getLatestRelease } from '@/lib/releases';
import { Navbar } from '@/components/navbar';
import { ParallaxHero } from '@/components/parallax-hero';
import { ScrollStoryStage } from '@/components/scroll-story-stage';
import { HorizontalScrollRail } from '@/components/horizontal-scroll-rail';
import { ScrollTextReveal } from '@/components/scroll-text-reveal';
import { DownloadHub } from '@/components/download-hub';
import { FaqSection } from '@/components/faq-section';
import { Footer } from '@/components/footer';

export const revalidate = 300;

export default async function HomePage() {
  const release = await getLatestRelease();

  return (
    <main className="relative min-h-screen bg-canvas text-ink">
      <Navbar />
      <ParallaxHero release={release} />
      <ScrollStoryStage />
      <HorizontalScrollRail />
      <ScrollTextReveal />
      <DownloadHub release={release} />
      <FaqSection />
      <Footer release={release} />
    </main>
  );
}
