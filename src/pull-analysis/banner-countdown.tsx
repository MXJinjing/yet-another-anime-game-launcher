import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js";
import { bannerPortraitUrls } from "./banner-portrait";
import {
  activeBanners,
  bannerProgress,
  formatBannerDuration,
  type BannerScheduleEntry,
} from "./banner-schedule";
import {
  currentBannerSchedule,
  loadBannerSchedule,
  subscribeBannerSchedule,
} from "./banner-schedule-refresh";
import type { PullGame } from "./games";

function BannerCard(props: {
  banner: BannerScheduleEntry;
  now: number;
  chinese: boolean;
}) {
  const [failed, setFailed] = createSignal<string[]>([]);
  const portraitUrls = createMemo(() =>
    bannerPortraitUrls(props.banner.game, props.banner.portrait)
  );
  const portrait = () => portraitUrls().find(url => !failed().includes(url));
  const progress = () =>
    bannerProgress(props.banner.start, props.banner.end, props.now);
  const remaining = () => Math.max(0, props.banner.end - props.now);
  const total = () => Math.max(0, props.banner.end - props.banner.start);
  const elapsed = () =>
    Math.min(Math.max(0, props.now - props.banner.start), total());

  return (
    <article class="pull-analysis-banner-card">
      <div class="pull-analysis-banner-portrait">
        <Show
          when={portrait()}
          fallback={
            <span aria-hidden="true">{props.banner.character.slice(0, 1)}</span>
          }
        >
          {source => (
            <img
              src={source()}
              alt=""
              loading="lazy"
              decoding="async"
              referrerpolicy="no-referrer"
              onError={event => {
                const current = event.currentTarget.src;
                setFailed(previous =>
                  previous.includes(current) ? previous : [...previous, current]
                );
              }}
            />
          )}
        </Show>
        <span class="pull-analysis-banner-star" aria-label="5-star">
          5★
        </span>
      </div>
      <div class="pull-analysis-banner-body">
        <div class="pull-analysis-banner-titles">
          <strong title={props.banner.character}>
            {props.banner.character}
          </strong>
          <span title={props.banner.banner}>{props.banner.banner}</span>
        </div>
        <div class="pull-analysis-banner-time">
          <span>
            {props.chinese ? "剩余 " : ""}
            {formatBannerDuration(remaining(), props.chinese)}
            {props.chinese ? "" : " left"}
          </span>
          <span>{progress()}%</span>
        </div>
        <div
          class="pull-analysis-banner-progress"
          role="progressbar"
          aria-valuemin="0"
          aria-valuemax="100"
          aria-valuenow={progress()}
          aria-label={
            props.chinese
              ? `${props.banner.character}卡池进度`
              : `${props.banner.character} banner progress`
          }
        >
          <span style={{ width: `${progress()}%` }} />
        </div>
        <div class="pull-analysis-banner-foot">
          <span>
            {props.chinese ? "已过 " : "Elapsed "}
            {formatBannerDuration(elapsed(), props.chinese)}
          </span>
          <span>
            {props.chinese ? "共 " : "of "}
            {formatBannerDuration(total(), props.chinese)}
          </span>
        </div>
      </div>
    </article>
  );
}

export function BannerCountdown(props: {
  game: PullGame;
  chinese: boolean;
  opened: boolean;
}) {
  const [now, setNow] = createSignal(Date.now());
  const [schedule, setSchedule] = createSignal<readonly BannerScheduleEntry[]>(
    currentBannerSchedule()
  );
  createEffect(() => {
    if (!props.opened) return;
    const unsubscribe = subscribeBannerSchedule(entries =>
      setSchedule(entries)
    );
    onCleanup(unsubscribe);
    void loadBannerSchedule().then(entries => setSchedule(entries));
  });
  createEffect(() => {
    if (!props.opened) return;
    setNow(Date.now());
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      const active = activeBanners(
        props.game,
        current,
        currentBannerSchedule()
      );
      void loadBannerSchedule({ force: active.length === 0 }).then(entries =>
        setSchedule(entries)
      );
    }, 30000);
    onCleanup(() => clearInterval(timer));
  });
  const banners = createMemo(() =>
    activeBanners(props.game, now(), schedule())
  );

  return (
    <Show when={banners().length > 0}>
      <section
        class="pull-analysis-banner-section"
        aria-label={props.chinese ? "当前卡池" : "Current banners"}
      >
        <div class="pull-analysis-banner-heading">
          <h3>{props.chinese ? "当前卡池" : "Current banners"}</h3>
          <span>
            {props.chinese ? "服务器时间 UTC+8" : "Server time UTC+8"}
          </span>
        </div>
        <div class="pull-analysis-banner-list">
          <For each={banners()}>
            {banner => (
              <BannerCard banner={banner} now={now()} chinese={props.chinese} />
            )}
          </For>
        </div>
      </section>
    </Show>
  );
}
