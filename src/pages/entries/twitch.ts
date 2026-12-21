import '../../app/carry-settings.ts';
import { planningRedirectHref } from '../../features/twitch/series.js';

// Twitch 新作觀測 became part of 開台選題 on 2026-11-29: old addresses land
// there with their search, source, sort, region and history-archive settings.
location.replace(planningRedirectHref(location.search) + location.hash);
