"use client";

/* eslint-disable @next/next/no-img-element -- already-optimised WebP served
   from /public. next/image would re-encode per requested width for no gain
   on files that are already 8-30 KB, and would drop the intrinsic sizing
   these fixed-height logo rows rely on. */
import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import {
  ArrowRight,
  Briefcase,
  ChartLine,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Code2,
  Globe,
  HeartPulse,
  Megaphone,
  Monitor,
  PenTool,
  Star,
  Users,
  Wallet,
} from "lucide-react";

import { SectionHeading } from "@/components/ui/section-heading";
import { VelocityMarquee } from "@/components/motion/velocity-marquee";
import { TestimonialCarousel } from "@/components/marketing/testimonial-carousel";
import { SkillStudentsDialog } from "./skill-students-dialog";
import { presentFeaturedSkills } from "@/lib/content/featured-present";
import type {
  CmsPartner,
  CmsFeaturedSkill,
  CmsHappyFace,
} from "@/lib/content/types";
import { cn } from "@/lib/utils";

/* ==========================================================================
   Partner marquee
   ========================================================================== */

export function PartnersMarquee({ partners }: { partners: CmsPartner[] }) {
  if (!partners.length) return null;

  return (
    <section className="section-y-tight border-y border-ink-100 bg-ink-50/70">
      <div className="container-page">
        <p className="text-center text-2xs font-semibold uppercase tracking-[0.18em] text-text-subtle">
          Working with teams at{" "}
          <span className="text-primary">leading organisations</span>
        </p>
      </div>

      <VelocityMarquee duration={38} className="mt-8">
        {partners.map((p) => (
          <PartnerCard key={p.id} partner={p} />
        ))}
      </VelocityMarquee>
    </section>
  );
}

/**
 * Partner logo.
 *
 * No card chrome. The uploaded assets are inconsistent - Stagelife's is a
 * solid black rectangle, the rest are transparent PNGs - and putting each one
 * in its own white bordered box made that inconsistency read as a set of
 * mismatched tiles. Dropping the chrome and fixing a single height lets them
 * sit as a logo wall, which is what this is, and the odd asset stops looking
 * like a bug.
 *
 * The assets themselves are the partners' brand marks and are rendered
 * as supplied. Ask Findtern to re-upload the ones with baked-in backgrounds
 * on transparency.
 */
function PartnerCard({ partner }: { partner: CmsPartner }) {
  const inner = (
    <div className="flex h-20 w-48 items-center justify-center px-3 transition-opacity duration-300 group-hover/logo:opacity-100 sm:w-56">
      <img
        src={partner.logoUrl}
        alt={partner.name}
        width={176}
        height={56}
        loading="lazy"
        decoding="async"
        className="max-h-16 w-auto max-w-full object-contain opacity-90"
      />
    </div>
  );

  const cls = "group/logo shrink-0";

  return partner.href ? (
    <a
      href={partner.href}
      target="_blank"
      rel="noreferrer noopener"
      className={cls}
    >
      {inner}
    </a>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

/* ==========================================================================
   Featured skills
   ========================================================================== */

const SKILL_ICONS: Record<string, typeof PenTool> = {
  "fa-pen-nib": PenTool,
  "fa-chart-line": ChartLine,
  "fa-bullhorn": Megaphone,
  "fa-wallet": Wallet,
  "fa-desktop": Monitor,
  "fa-code": Code2,
  "fa-briefcase": Briefcase,
  "fa-users": Users,
  "fa-star": Star,
  "fa-globe": Globe,
  "fa-heart-pulse": HeartPulse,
  "fa-circle": CircleDot,
  design: PenTool,
  sales: ChartLine,
  marketing: Megaphone,
  finance: Wallet,
  technology: Monitor,
  engineering: Code2,
  business: Briefcase,
  hr: Users,
  "social-media-content": Megaphone,
  operations: Briefcase,
  healthcare: HeartPulse,
};

/**
 * Featured skills: a hand-scrolled rail, not an auto-moving marquee. The marquee only paused on mouse hover, so on a
 * phone the cards slid away under a tapping thumb, nothing could be scrolled by hand, and the clones were hidden
 * from the keyboard. This rail scrolls by swipe, trackpad, Tab (focus scrolls the card into view) and the arrow
 * buttons, snaps card by card, and needs no motion at all.
 */
export function SkillsMarquee({ skills }: { skills: CmsFeaturedSkill[] }) {
  const [selectedSkill, setSelectedSkill] = useState<CmsFeaturedSkill | null>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ start: true, end: true });
  const shown = presentFeaturedSkills(skills);
  const count = shown.length;

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const update = () =>
      setEdge({ start: rail.scrollLeft <= 1, end: rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 1 });
    update();
    rail.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(rail);
    return () => {
      rail.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [count]);

  if (!count) return null;

  const page = (dir: -1 | 1) => {
    const rail = railRef.current;
    if (rail) rail.scrollBy({ left: dir * rail.clientWidth * 0.8 });
  };
  const fits = edge.start && edge.end;
  const arrow =
    "flex size-11 items-center justify-center rounded-full border border-ink-200 bg-white text-ink-700 shadow-sm transition-colors duration-200 ease-ease-out hover:border-primary hover:text-primary focus-visible:outline-2 focus-visible:outline-primary disabled:pointer-events-none disabled:opacity-40";

  return (
    <section className="section-y">
      <div className="container-page">
        <SectionHeading
          lead="Featured"
          accent="Skills"
          sub="Explore pre-interviewed student candidates and verified talent ready for immediate hire."
        />

        <div className={cn("mt-8 flex h-11 justify-end gap-2", fits && "invisible")}>
          <button type="button" aria-label="Previous skills" disabled={edge.start} onClick={() => page(-1)} className={arrow}>
            <ChevronLeft className="size-5" aria-hidden />
          </button>
          <button type="button" aria-label="Next skills" disabled={edge.end} onClick={() => page(1)} className={arrow}>
            <ChevronRight className="size-5" aria-hidden />
          </button>
        </div>

        <div
          ref={railRef}
          role="group"
          aria-label="Featured skills"
          className={cn(
            "-mx-2 flex snap-x snap-mandatory scroll-smooth overflow-x-auto overscroll-x-contain motion-reduce:scroll-auto",
            "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            "mt-2",
          )}
        >
          {shown.map((s) => (
            <SkillCard key={s.id} skill={s} onSelect={setSelectedSkill} />
          ))}
        </div>
      </div>

      <SkillStudentsDialog
        skill={selectedSkill}
        isOpen={Boolean(selectedSkill)}
        onClose={() => setSelectedSkill(null)}
      />
    </section>
  );
}

function SkillCard({
  skill,
  onSelect,
}: {
  skill: CmsFeaturedSkill;
  onSelect: (skill: CmsFeaturedSkill) => void;
}) {
  const Icon = SKILL_ICONS[skill.iconClass] ?? CircleDot;

  return (
    // Every card is the same box: a tilt on a row that is already moving read
    // as the card slipping, and two-line titles made neighbours jump in
    // height. The title keeps a two-line slot so all cards line up.
    <div className="w-64 shrink-0 snap-start px-2 py-2">
      <button
        type="button"
        onClick={() => onSelect(skill)}
        className="group/skill flex h-[11.5rem] w-full cursor-pointer flex-col gap-3 rounded-2xl border border-ink-200 bg-white p-5 text-left transition-[border-color,box-shadow,transform] duration-200 ease-ease-out hover:-translate-y-0.5 hover:border-primary hover:shadow-md focus-visible:outline-2 focus-visible:outline-primary"
      >
        <span className="inline-flex size-11 items-center justify-center rounded-xl bg-gradient-to-br from-brand-50 to-brand-100 text-primary transition-colors duration-200 ease-ease-out group-hover/skill:from-primary group-hover/skill:to-brand-800 group-hover/skill:text-white">
          <Icon className="size-5" aria-hidden />
        </span>

        <h3 className="line-clamp-2 min-h-[2.75rem] text-base font-semibold leading-snug tracking-tight text-ink-900 transition-colors group-hover/skill:text-primary">
          {skill.title}
        </h3>
        {skill.metaText ? (
          <p className="mt-1 text-xs text-text-subtle">{skill.metaText}</p>
        ) : null}

        <div className="mt-auto flex w-full items-center justify-between border-t border-ink-100 pt-3">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-primary">
            <Users className="size-3.5" aria-hidden />
            <span>{skill.resourceCount} {skill.resourceCount === 1 ? "student" : "students"}</span>
          </span>
          <span className="flex items-center gap-1 text-xs font-medium text-ink-600 transition-colors group-hover/skill:text-primary">
            <span>View bench</span>
            <ArrowRight className="size-3 transition-transform duration-200 group-hover/skill:translate-x-0.5" aria-hidden />
          </span>
        </div>
      </button>
    </div>
  );
}

/* ==========================================================================
   Happy Faces
   ========================================================================== */

export function HappyFaces({ faces }: { faces: CmsHappyFace[] }) {
  if (!faces.length) return null;

  return (
    <section className="section-y bg-ink-50/60">
      <div className="container-page">
        <SectionHeading
          lead="Happy"
          accent="Faces"
          sub="Interns and employers on what actually happened."
        />
        <div className="mt-12">
          <TestimonialCarousel
            testimonials={faces.map((f) => ({
              id: f.id,
              name: f.name,
              role: f.company ? `${f.title} · ${f.company}` : f.title,
              quote: f.quote,
              avatarUrl: f.avatarUrl,
            }))}
          />
        </div>
      </div>
    </section>
  );
}

/* ==========================================================================
   About - exported from here so the collage can reuse the masking helper
   ========================================================================== */

export function CirclePhoto({
  src,
  alt,
  className,
  sizes = "(max-width: 1024px) 45vw, 22vw",
  priority,
}: {
  src: string;
  alt: string;
  className?: string;
  sizes?: string;
  priority?: boolean;
}) {
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-full border-4 border-white bg-ink-100 shadow-xl",
        className,
      )}
    >
      <Image
        src={src}
        alt={alt}
        fill
        sizes={sizes}
        priority={priority}
        className="object-cover"
      />
    </div>
  );
}
