import { PageTourButton } from "./PageTourButton";
import { FeatureTour } from "./FeatureTour";
import { SEARCH_ASK_TOUR } from "../lib/search-ask-tour";

/**
 * The page bar's tours: "Show me around" for the page on screen, and the
 * search-and-ask spotlight. The tour engine and its 2,000 lines of tour
 * definitions load with this file once the shell has settled, not with the
 * boot bundle (GRE-8208).
 */
export function PageTours() {
  return (
    <>
      <PageTourButton />
      <FeatureTour tour={SEARCH_ASK_TOUR} className="hidden" />
    </>
  );
}
