import { RadarTwitch as D } from "./data.js";
import { RadarStorage } from "../../data/storage.ts";
import { isRecord } from "../../data/contracts.ts";
import { registry, mapping, publicCatalog } from "./model.js";

function publishedContract(path, value) {
  if (!isRecord(value)) return false;
  if (path.endsWith("/twitch_live.json")) return Boolean(D.timestamp(value.generated_at)) &&
    (value.schema_version === 2 && Array.isArray(value.candidate_games) || value.schema_version == null && Array.isArray(value.top_games));
  if (path.endsWith("/twitch_tracking.json")) return Boolean(registry(value));
  if (path.endsWith("/twitch_steam_mapping.json")) return Boolean(mapping(value));
  if (path.endsWith("/catalog.json")) return Boolean(publicCatalog(value));
  // The closing view keeps the raw day file's shape.
  const day = path.match(/\/twitch_history(?:_close)?\/(\d{4}-\d{2}-\d{2})\.json$/)?.[1];
  return !day || value.schema_version === 1 && value.date === day && value.timezone === "Asia/Taipei" && isRecord(value.hours);
}
export async function readPublishedJSON(path, optional = false, sources = null) {
  const result = await RadarStorage.readJSONResult(path, value => publishedContract(path, value), { force:true, allowStale:false });
  if (sources) sources[path] = result;
  if (result.data) return result.data;
  if (optional && result.status === "unavailable" && result.error === "http_404") return null;
  throw new Error(result.error || "INVALID_JSON");
}
export async function readCurrentTwitchSnapshot(previousData = null, sources = null) {
  const readJSON = (path, optional) => readPublishedJSON(path, optional, sources);
  const [liveResult, trackingResult, mappingResult, catalogResult] = await Promise.allSettled([readJSON("./data/twitch_live.json"),readJSON("./data/twitch_tracking.json",true),readJSON("./data/twitch_steam_mapping.json",true),readJSON("./data/catalog.json",true)]);
  if (liveResult.status !== "fulfilled") throw liveResult.reason;
  const previousRegistry = previousData?.tracking_registry, previousMapping = previousData?.steam_mapping, previousCatalog = previousData?.public_catalog;
  let suppliedRegistry = trackingResult.status === "fulfilled" && trackingResult.value != null ? trackingResult.value : previousRegistry;
  let suppliedMapping = mappingResult.status === "fulfilled" && mappingResult.value != null ? mappingResult.value : previousMapping;
  let suppliedCatalog = catalogResult.status === "fulfilled" && catalogResult.value != null ? catalogResult.value : previousCatalog;
  let data = D.normalize(liveResult.value,suppliedRegistry,suppliedMapping,suppliedCatalog);
  const invalidTracking = data.tracking_registry_invalid, invalidMapping = data.steam_mapping_invalid, invalidCatalog = data.public_catalog_invalid;
  if (invalidTracking) suppliedRegistry = previousRegistry;
  if (invalidMapping) suppliedMapping = previousMapping;
  if (invalidCatalog) suppliedCatalog = previousCatalog;
  if (invalidTracking || invalidMapping || invalidCatalog) data = D.normalize(liveResult.value,suppliedRegistry,suppliedMapping,suppliedCatalog);
  data.tracking_warning = trackingResult.status !== "fulfilled" || (trackingResult.value == null && Boolean(previousRegistry)) || invalidTracking;
  data.mapping_warning = mappingResult.status !== "fulfilled" || (mappingResult.value == null && Boolean(previousMapping)) || invalidMapping || catalogResult.status !== "fulfilled" || (catalogResult.value == null && Boolean(previousCatalog)) || invalidCatalog;
  return data;
}
