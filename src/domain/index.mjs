import { validDate, todayInTaipei, offsetDate, releaseWindowText } from './dates.mjs';
import { savedID, saveID, isSaved, gameKey, nintendoSteamIdentity } from './identity.mjs';
import { nativePlatformIDs, nativePlatformOrder } from './constants.mjs';
import { cardPlatformBadge, cardPlatformChips, platformFamily, platformFullNames } from './platforms.mjs';
import { cardMultiplayerBadge } from './multiplayer.mjs';
import { nintendoURL, platformURL, nintendoLanguageURL, nintendoHongKongDateURL, storeLabel } from './storefronts.mjs';
import { platformLanguageSupport, nintendoLanguageSupport, nintendoCardLanguages } from './languages.mjs';
import { platformEdition, nintendoEdition, releaseEditionBadges, releaseDisplayNames, releaseCardNames } from './editions.mjs';
import { japanInTaipei, nintendoReleaseAudited, officialTaiwanReleaseTime, officialInJapanTime, usDateInTaipei } from './release-audit.mjs';
import { detailURL, popularityCompare, calendarFeatured, unique, cardGames, selectGames } from './collections.mjs';
import { consoleInterest, consoleInterestCompare, popscoreTop } from './interest.mjs';
import { releaseEvidence, dayEvidence, releaseClock, estimatedRelease, estimatedDay, releaseState, platformFirstReleases, platformsOnDate,
  otherPlatformReleases, releaseStatusGroups, releaseStateText, unlistedReleaseNote, shortReleaseDay, otherPlatformPhrases } from './release-display.mjs';
import { imageURL, exactReleaseDate, hasTwitchAdmission, hasTaiwanStoreDateAuthority, isTwitchQualified, normalize, normalizeDelayed,
  estimateText } from '../data/steam.mjs';
import { nintendoGames } from '../data/native.mjs';
import { datasets, twitchReferencePages, twitchCatalogPages } from '../data/datasets.mjs';
import { withPageVersions } from './merge.mjs';

// Migration facade: legacy pages can keep their established API while modules
// and new views import individual domain rules without global dependencies.
export const RadarData = {
  validDate, todayInTaipei, offsetDate, releaseWindowText, imageURL, exactReleaseDate,
  hasTwitchAdmission, hasTaiwanStoreDateAuthority, isTwitchQualified, normalize, normalizeDelayed, estimateText,
  savedID, saveID, isSaved, gameKey, nativePlatformIDs, nativePlatformOrder,
  cardPlatformBadge, cardPlatformChips, platformFamily, platformFullNames,
  cardMultiplayerBadge, nintendoSteamIdentity, nintendoURL,
  platformURL, storeLabel, platformLanguageSupport, platformEdition,
  nativeCardLanguages: nintendoCardLanguages,
  nativeReleaseAudited: nintendoReleaseAudited,
  nintendoHongKongDateURL, officialTaiwanReleaseTime, japanInTaipei, officialInJapanTime, usDateInTaipei, nintendoLanguageURL,
  nintendoLanguageSupport, nintendoCardLanguages, nintendoEdition,
  releaseEditionBadges, releaseDisplayNames, releaseCardNames, nintendoGames, detailURL,
  popularityCompare, calendarFeatured, unique, cardGames, datasets, selectGames,
  consoleInterest, consoleInterestCompare, popscoreTop,
  releaseEvidence, dayEvidence, releaseClock, estimatedRelease, estimatedDay, releaseState, platformFirstReleases, platformsOnDate,
  otherPlatformReleases, releaseStatusGroups, releaseStateText, unlistedReleaseNote, shortReleaseDay, otherPlatformPhrases,
  withPageVersions, twitchReferencePages, twitchCatalogPages,
};

export {
  validDate, todayInTaipei, offsetDate, releaseWindowText, imageURL, exactReleaseDate,
  hasTwitchAdmission, hasTaiwanStoreDateAuthority, isTwitchQualified, normalize, normalizeDelayed, estimateText,
  savedID, saveID, isSaved, gameKey, nativePlatformIDs, nativePlatformOrder,
  cardPlatformBadge, cardPlatformChips, platformFamily, platformFullNames,
  cardMultiplayerBadge, nintendoSteamIdentity, nintendoURL,
  platformURL, storeLabel, platformLanguageSupport, platformEdition,
  nintendoHongKongDateURL, officialTaiwanReleaseTime, japanInTaipei, officialInJapanTime, usDateInTaipei, nintendoLanguageURL,
  nintendoLanguageSupport, nintendoCardLanguages, nintendoEdition,
  releaseEditionBadges, releaseDisplayNames, releaseCardNames, nintendoGames, detailURL,
  popularityCompare, calendarFeatured, unique, cardGames, datasets, selectGames,
  consoleInterest, consoleInterestCompare, popscoreTop,
  releaseEvidence, dayEvidence, releaseClock, estimatedRelease, estimatedDay, releaseState, platformFirstReleases, platformsOnDate,
  otherPlatformReleases, releaseStatusGroups, releaseStateText, unlistedReleaseNote, shortReleaseDay, otherPlatformPhrases,
  withPageVersions, twitchReferencePages, twitchCatalogPages,
};
export { nintendoReleaseAudited as nativeReleaseAudited } from './release-audit.mjs';
export { nintendoCardLanguages as nativeCardLanguages } from './languages.mjs';
export { normalizeBoundary } from '../data/boundary.mjs';
export default RadarData;
