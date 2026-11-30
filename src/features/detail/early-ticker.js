import { earlyAfterName, taipeiClock, taipeiDay } from './store.js';

const make = (tag, className = '', text = null) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text != null) element.textContent = text;
  return element;
};

/**
 * One entry of an early-play ticker (shared/flip-ticker.js): when it opens
 * (or 已開放), the game, the edition and the launch day, with the whole
 * sentence in its title (or `sentence`). `extra` adds a flag such as
 * 還沒人播; `href` makes it a link. Returns a factory, item(clone) → element.
 */
export function earlyTickerItem({ name, play, launch = '上市', href = '', extra = '', sentence = '' }) {
  return clone => {
    const item = make(href ? 'a' : 'span', 'flip-ticker-item');
    if (href) item.href = href;
    // 「12/07 09:00 起」; phones drop the hour to leave the name its room.
    const when = make('span', `flip-ticker-when${play.open ? ' is-open' : ''}`, play.open ? '已開放' : null);
    if (!play.open) {
      const clock = taipeiClock(play.startsAt);
      when.append(clock.slice(0, 5), make('span', 'flip-ticker-time', ` ${clock.slice(6)}`), ' 起');
    }
    item.append(when,
      make('span', 'flip-ticker-name', name),
      ...(play.edition ? [make('span', 'flip-ticker-edition', play.edition)] : []),
      make('span', 'flip-ticker-meta', `${taipeiDay(play.releaseAt)} ${launch}`),
      ...(extra ? [make('span', 'flip-ticker-flag', extra)] : []));
    const words = sentence || `${name}${earlyAfterName(play, launch)}`;
    item.title = words;
    if (!clone) item.setAttribute('aria-label', words);
    return item;
  };
}
