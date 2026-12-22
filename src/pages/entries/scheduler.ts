import '../../features/scheduler/styles.css';
// The two tickers' own styles, here so the first paint already has them.
import '../../shared/interactions/activity.css';
import '../../features/catalog/early-play.css';
import { bootstrap } from '../../app/bootstrap.ts';
bootstrap('scheduler').catch(error => {
  console.error('Unable to initialize game radar:', error);
  const notice = document.getElementById('notice') || document.getElementById('dataStatus');
  if (notice) { notice.hidden = false; notice.textContent = '網頁暫時無法載入，請重新整理後再試。'; }
});
