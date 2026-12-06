import type { ReactNode } from "react";
import {
  GlassAccordion,
  GlassAccordionContent,
  GlassAccordionItem,
  GlassAccordionList,
  GlassAccordionTrigger
} from "../components/liquid-glass/glass-accordion";

/** 单个可折叠区块：玻璃胶囊展开成卡片。 */
export function Disclosure({ title, children, className = "" }: { title: ReactNode; children: ReactNode; className?: string }) {
  return (
    <GlassAccordion tint={0.25} className={className}>
      <GlassAccordionList>
        <GlassAccordionItem value="panel">
          <GlassAccordionTrigger>{title}</GlassAccordionTrigger>
          <GlassAccordionContent>
            <div className="p-4">{children}</div>
          </GlassAccordionContent>
        </GlassAccordionItem>
      </GlassAccordionList>
    </GlassAccordion>
  );
}
