import { PersonalAiScreen } from "@/features/personal-ai/components/personal-ai-screen";
import "@/features/personal-ai/personal-ai.css";

/** `/personal-ai` (spec 0022): sem `AppHeader` nem tokens da plataforma; a identidade vive no CSS escopado `.pai`. */
export function PersonalAiPage() {
  return <PersonalAiScreen />;
}
