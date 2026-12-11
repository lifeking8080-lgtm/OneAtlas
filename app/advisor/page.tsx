import type { Metadata } from "next";
import AdvisorChat from "@/components/AdvisorChat";

export const metadata: Metadata = {
  title: "AI Advisor — OneAtlas",
  description: "Describe your project and get AI model recommendations from the OneAtlas database.",
};

export default function AdvisorPage() {
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-bold">AI Advisor</h1>
        <p className="mt-1 text-sm text-slate-400">
          Describe what you want to build and get model recommendations grounded in the OneAtlas database.
        </p>
      </div>
      <AdvisorChat />
    </div>
  );
}
