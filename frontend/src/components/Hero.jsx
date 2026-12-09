import React, { useState } from 'react';
import { ArrowRight, Play, ChevronLeft, ChevronRight } from 'lucide-react';

export default function Hero({ onBuildClick, onWatchSetupClick, onShowToast }) {
  const [currentSlide, setCurrentSlide] = useState(0);
  const totalSlides = 3;

  const handlePrev = (e) => {
    e.stopPropagation();
    const next = (currentSlide - 1 + totalSlides) % totalSlides;
    setCurrentSlide(next);
    onShowToast?.(`P1-X Edition • Slide ${next + 1} of ${totalSlides}`);
  };

  const handleNext = (e) => {
    e.stopPropagation();
    const next = (currentSlide + 1) % totalSlides;
    setCurrentSlide(next);
    onShowToast?.(`P1-X Edition • Slide ${next + 1} of ${totalSlides}`);
  };

  return (
    <section
      className="relative w-full overflow-hidden bg-[#080002] select-none border-b border-white/[0.08]"
      id="hero-section"
      aria-label="P1-X Racing Cockpit Hero"
    >
      {/* Full-Bleed Studio Backdrop - Expands 100% Edge-to-Edge to Both Sides */}
      <div className="absolute inset-0 z-0 overflow-hidden w-full h-full">
        <picture className="w-full h-full block">
          {/* Mobile-tailored full cockpit rig backdrop (<640px) */}
          <source srcSet="/hero-backdrop-mobile.webp?v=6" media="(max-width: 639px)" type="image/webp" />
          <source srcSet="/hero-backdrop-mobile.jpg?v=6" media="(max-width: 639px)" type="image/jpeg" />
          {/* Desktop Ultra-HD widescreen source */}
          <source srcSet="/hero-backdrop-ultra-hd.webp?v=14" type="image/webp" />
          <img
            src="/hero-backdrop-ultra-hd.jpg?v=14"
            alt="P1-X Sim Racing Cockpit - Slidesociety"
            loading="eager"
            fetchPriority="high"
            decoding="async"
            style={{
              imageRendering: '-webkit-optimize-contrast',
              transform: 'translateZ(0)',
              backfaceVisibility: 'hidden'
            }}
            className="w-full h-full object-cover object-bottom sm:object-center pointer-events-none"
          />
        </picture>
        {/* Subtle mobile top readability gradient for navbar clearance */}
        <div className="absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-[#080002]/80 to-transparent sm:hidden pointer-events-none" />
        {/* Bottom atmospheric vignette */}
        <div className="absolute inset-x-0 bottom-0 h-16 sm:h-20 bg-gradient-to-t from-[#070707] via-[#070707]/60 to-transparent pointer-events-none" />
      </div>

      {/* Responsive Content Container */}
      <div className="relative z-10 w-full max-w-[1920px] mx-auto h-[100dvh] min-h-[560px] flex items-start pt-24 sm:pt-36 md:pt-40 lg:pt-44 xl:pt-48">

        {/* Crisp Vector Typography & Actions (Matching Mockup Coordinates) */}
        <div className="relative z-10 w-full px-5 sm:px-10 lg:px-14 xl:px-16 pointer-events-none">
          <div className="max-w-[320px] sm:max-w-lg lg:max-w-xl mx-auto sm:mx-0 text-center sm:text-left">
            {/* Kicker Eyebrow */}
            <p className="font-sans text-[11px] sm:text-xs font-semibold tracking-[0.24em] text-white/85 uppercase mb-2 sm:mb-2.5">
              BUILD / RACE / UPGRADE
            </p>

            {/* Main Title: P1-X (Bold Italic Sans) */}
            <h1 className="font-sans font-black italic tracking-tight text-white uppercase leading-[0.88] text-6xl sm:text-6xl md:text-7xl lg:text-[88px] xl:text-[96px] drop-shadow-xl mb-2.5 sm:mb-3">
              P1-X
            </h1>

            {/* Two-Line Subtitle */}
            <div className="font-sans font-bold text-white text-xl sm:text-xl md:text-2xl lg:text-[26px] leading-[1.16] tracking-tight drop-shadow-md mb-6 sm:mb-7 lg:mb-8">
              <div>Build Your Own</div>
              <div>Sim Racing Cockpit</div>
            </div>

            {/* Interactive Pill Action Buttons */}
            <div className="flex flex-col sm:flex-row items-center justify-center sm:justify-start gap-3 sm:gap-4 w-full max-w-[260px] sm:max-w-none mx-auto sm:mx-0 pointer-events-auto">
              {/* Primary White Button: Build Yours → */}
              <button
                type="button"
                onClick={onBuildClick}
                className="group shrink-0 w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 lg:px-7 py-3 bg-white hover:bg-neutral-100 text-black font-sans font-bold text-sm tracking-wide rounded-full shadow-xl shadow-black/50 transition-all duration-200 hover:scale-105 active:scale-95"
              >
                <span>Build Yours</span>
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" strokeWidth={2.5} />
              </button>

              {/* Secondary Outline Glass Button: ▷ Watch Setup */}
              <button
                type="button"
                onClick={onWatchSetupClick}
                className="group shrink-0 w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 lg:px-7 py-3 bg-black/25 hover:bg-white/10 text-white font-sans font-semibold text-sm tracking-wide rounded-full border border-white/50 hover:border-white/90 backdrop-blur-sm transition-all duration-200 hover:scale-105 active:scale-95 shadow-lg"
              >
                <Play className="w-3.5 h-3.5 fill-transparent stroke-white" strokeWidth={2} />
                <span>Watch Setup</span>
              </button>
            </div>
          </div>
        </div>

        {/* Bottom Carousel Indicator Dots & Arrow Navigation */}
        <div className="absolute inset-x-0 bottom-6 sm:inset-x-auto sm:bottom-10 lg:bottom-12 xl:bottom-14 sm:right-9 lg:right-14 z-20 flex flex-col sm:flex-row flex-nowrap items-center justify-center gap-3 sm:gap-4 lg:gap-5">
          {/* Indicator Dots */}
          <div className="flex items-center gap-1.5 cursor-pointer shrink-0">
            {[0, 1, 2].map((idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setCurrentSlide(idx);
                  onShowToast?.(`P1-X Edition • Slide ${idx + 1} of ${totalSlides}`);
                }}
                className={`transition-all duration-300 rounded-full ${
                  idx === currentSlide
                    ? 'w-6 h-1.5 bg-white shadow-sm'
                    : 'w-1.5 h-1.5 bg-white/40 hover:bg-white/70'
                }`}
                aria-label={`Go to slide ${idx + 1}`}
              />
            ))}
          </div>

          {/* Previous / Next Arrow Buttons */}
          <div className="flex items-center gap-2.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePrev}
              className="w-9 h-9 sm:w-8 sm:h-8 lg:w-9 lg:h-9 rounded-full border border-white/30 hover:border-white bg-black/25 hover:bg-white/10 backdrop-blur flex items-center justify-center text-white/80 hover:text-white transition-all hover:scale-105 active:scale-90"
              aria-label="Previous slide"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleNext}
              className="w-9 h-9 sm:w-8 sm:h-8 lg:w-9 lg:h-9 rounded-full border border-white/30 hover:border-white bg-black/25 hover:bg-white/10 backdrop-blur flex items-center justify-center text-white/80 hover:text-white transition-all hover:scale-105 active:scale-90"
              aria-label="Next slide"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

      </div>
    </section>
  );
}
