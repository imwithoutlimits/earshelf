/** Oracle persistence adapter: all database and object-storage operations route through the private Cloudflare D1/R2 bridge. */
import { cfRest, cfStorageDownload, cfStorageUpload, cfSignedUrl, cfStorageRemove, cfDeleteUserContent, deletionPlan } from './cloudflare.ts';
export { deletionPlan };
export const rest = cfRest;
export const storageDownload = cfStorageDownload;
export const storageUpload = cfStorageUpload;
export const signedUrl = cfSignedUrl;
export const storageRemove = cfStorageRemove;
export const deleteUserContent = cfDeleteUserContent;
export const PRODUCT_TABLES = ['wells','playlists','audio_assets','playback_progress','bookmarks','highlights','notes','downloads','search_queries','recommendations','notifications','processing_jobs','ai_generations','user_preferences','usage_events','review_cards','xp_events','activity_days','listening_sessions','weekly_targets','badge_awards','weekly_insights','vault_comments','vault_items','vault_members','vaults','push_subscriptions','admin_user_seen','research_projects','research_jobs','research_revisions','research_sources','research_claims'];
