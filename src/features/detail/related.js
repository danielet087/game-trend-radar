import { createApp, h, Fragment } from 'vue';
import RelatedGameCard from './components/RelatedGameCard.vue';

/** 相似遊戲: the three closest games by shared TAGs, or by release day without any. */
export function createRelatedGames(ctx) {
  const { $, node, D, R, state } = ctx;
  let cardsApp = null;
  function clearCards() { cardsApp?.unmount(); cardsApp = null; }
  function renderRelated() {
    const result = R.recommendations(state.currentGame, state.candidates, '', 3), grid = $('gameRelatedGrid');
    clearCards();
    grid.replaceChildren();
    if (!result.games.length) {
      const empty = node('div', 'empty-state');
      empty.append(node('span', 'empty-symbol', '◎'), node('h3', '', '下一款新發現，正在路上'),
        node('p', '', '目前沒有其他符合條件的遊戲，之後有新作就會出現在這裡。'));
      grid.append(empty);
      return;
    }
    cardsApp = createApp({ render: () => h(Fragment, result.games.map(game => h(RelatedGameCard,
      { key: D.detailURL(game), game, basis: result.basis, ctx }))) });
    cardsApp.mount(grid);
  }
  function showMessage(message) {
    clearCards();
    $('gameRelatedGrid').replaceChildren(node('p', 'related-loading', message));
  }
  return { renderRelated, showMessage, destroy: clearCards };
}
