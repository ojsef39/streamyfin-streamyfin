import { Ionicons } from "@expo/vector-icons";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client";
import { FlashList, type ViewToken } from "@shopify/flash-list";
import { useInfiniteQuery, useQueries } from "@tanstack/react-query";
import { useFocusEffect } from "expo-router";
import { useAtomValue } from "jotai";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ActivityIndicator,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { ItemImage } from "@/components/common/ItemImage";
import { Text } from "@/components/common/Text";
import {
  EPG_FAVORITE_ICON_SIZE,
  EPG_ICON_COLOR_INACTIVE,
  EPG_PROGRESS_BAR_HEIGHT,
} from "@/components/livetv/constants";
import { useChannelPress } from "@/components/livetv/useChannelPress";
import { Colors } from "@/constants/Colors";
import {
  LIVE_TV_CHANNEL_PAGE_SIZE,
  LIVE_TV_CHANNEL_PROGRAM_REFRESH_MS,
  LIVE_TV_CHANNEL_SEARCH_DELAY_MS,
} from "@/constants/LiveTVGuide";
import { useFavorite } from "@/hooks/useFavorite";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import {
  channelNowNext,
  getChannelPage,
  getChannelPrograms,
} from "@/utils/jellyfin/liveTvChannels";
import { nextStartIndex } from "@/utils/jellyfin/search";

const CHANNEL_LOGO_SIZE = 48;

function ChannelItem({
  channel,
  current,
  next,
  now,
}: {
  channel: BaseItemDto;
  current?: BaseItemDto;
  next?: BaseItemDto;
  now: number;
}) {
  const { t } = useTranslation();
  const { isFavorite, toggleFavorite } = useFavorite(channel);
  const { onPress, onLongPress } = useChannelPress({
    ...channel,
    CurrentProgram: current,
  });
  const name =
    channel.Name || channel.ChannelNumber || t("live_tv.unnamed_channel");
  const title =
    channel.Name && channel.ChannelNumber
      ? t("live_tv.numbered_channel", { number: channel.ChannelNumber, name })
      : name;
  const progress =
    current?.StartDate && current.EndDate
      ? (now - Date.parse(current.StartDate)) /
        (Date.parse(current.EndDate) - Date.parse(current.StartDate))
      : null;

  return (
    <View className='flex-row items-center px-4 py-2'>
      <TouchableOpacity
        accessibilityRole='button'
        accessibilityLabel={t("live_tv.play_channel", { channel: title })}
        onPress={onPress}
        onLongPress={onLongPress}
        className='flex-1 flex-row items-center'
      >
        {channel.ImageTags?.Primary ? (
          <ItemImage
            style={{ width: CHANNEL_LOGO_SIZE, height: CHANNEL_LOGO_SIZE }}
            width={CHANNEL_LOGO_SIZE}
            contentFit='contain'
            item={channel}
          />
        ) : null}
        <View className={channel.ImageTags?.Primary ? "ml-3 flex-1" : "flex-1"}>
          <Text className='font-bold' numberOfLines={1}>
            {title}
          </Text>
          <Text className='text-xs text-neutral-400' numberOfLines={1}>
            {current?.Name
              ? t("live_tv.now_program", { program: current.Name })
              : t("live_tv.no_current_listing")}
          </Text>
          {next?.Name ? (
            <Text className='text-xs text-neutral-400' numberOfLines={1}>
              {t("live_tv.next_program", { program: next.Name })}
            </Text>
          ) : null}
          {progress !== null && (
            <View
              className='mt-1 self-stretch overflow-hidden rounded bg-neutral-800'
              style={{ height: EPG_PROGRESS_BAR_HEIGHT }}
            >
              <View
                style={{
                  width: `${progress * 100}%`,
                  height: "100%",
                  backgroundColor: Colors.primary,
                }}
              />
            </View>
          )}
        </View>
      </TouchableOpacity>
      <TouchableOpacity
        onPress={toggleFavorite}
        accessibilityRole='button'
        accessibilityLabel={t(
          isFavorite
            ? "live_tv.remove_channel_favorite"
            : "live_tv.add_channel_favorite",
          { channel: title },
        )}
        className='p-3'
      >
        <Ionicons
          name={isFavorite ? "heart" : "heart-outline"}
          size={EPG_FAVORITE_ICON_SIZE}
          color={isFavorite ? Colors.primary : EPG_ICON_COLOR_INACTIVE}
        />
      </TouchableOpacity>
    </View>
  );
}

function ChannelLineup({
  search,
  favoritesOnly,
}: {
  search: string;
  favoritesOnly: boolean;
}) {
  const { t } = useTranslation();
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const userId = user?.Id;
  const lineup = useInfiniteQuery({
    queryKey: [
      "livetv",
      "channel-lineup",
      api?.basePath,
      userId,
      search,
      favoritesOnly,
    ],
    queryFn: ({ pageParam, signal }) =>
      getChannelPage({
        api: api!,
        userId: userId!,
        search,
        favoritesOnly,
        startIndex: pageParam,
        signal,
      }),
    initialPageParam: 0,
    getNextPageParam: (_lastPage, pages) => nextStartIndex(pages),
    enabled: !!api && !!userId,
  });
  const channels = useMemo(
    () =>
      lineup.data?.pages
        .flatMap((page) => page.Items ?? [])
        .filter((item) => !!item.Id) ?? [],
    [lineup.data],
  );

  const [now, setNow] = useState(Date.now);
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      setNow(Date.now());
      const timer = setInterval(
        () => setNow(Date.now()),
        LIVE_TV_CHANNEL_PROGRAM_REFRESH_MS,
      );
      return () => {
        setFocused(false);
        clearInterval(timer);
      };
    }, []),
  );

  const [visiblePage, setVisiblePage] = useState({ first: 0, last: 0 });
  const updateVisiblePage = useCallback(
    ({ viewableItems }: { viewableItems: ViewToken<BaseItemDto>[] }) => {
      const indexes = viewableItems.flatMap(({ index }) =>
        index === null ? [] : [Math.floor(index / LIVE_TV_CHANNEL_PAGE_SIZE)],
      );
      if (!indexes.length) return;
      const first = Math.min(...indexes);
      const last = Math.max(...indexes);
      setVisiblePage((page) =>
        page.first === first && page.last === last ? page : { first, last },
      );
    },
    [],
  );

  const programQueries = useQueries({
    queries: Array.from(
      { length: visiblePage.last - visiblePage.first + 1 },
      (_, offset) => {
        const start = (visiblePage.first + offset) * LIVE_TV_CHANNEL_PAGE_SIZE;
        const channelIds = channels
          .slice(start, start + LIVE_TV_CHANNEL_PAGE_SIZE)
          .map((channel) => channel.Id!)
          .sort();
        return {
          queryKey: [
            "livetv",
            "channel-now-next",
            api?.basePath,
            userId,
            channelIds,
          ],
          queryFn: ({ signal }: { signal: AbortSignal }) =>
            getChannelPrograms(api!, userId!, channelIds, signal),
          enabled: focused && !!api && !!userId && channelIds.length > 0,
          staleTime: LIVE_TV_CHANNEL_PROGRAM_REFRESH_MS,
          refetchInterval: focused ? LIVE_TV_CHANNEL_PROGRAM_REFRESH_MS : false,
        };
      },
    ),
  });
  const programs = channelNowNext(
    programQueries.flatMap(({ data }) => data ?? []),
    now,
  );

  const fetchMore = () => {
    if (lineup.hasNextPage && !lineup.isFetching) void lineup.fetchNextPage();
  };

  const retry = (onPress: () => void) => (
    <TouchableOpacity
      onPress={onPress}
      accessibilityRole='button'
      className='items-center px-4 py-3'
    >
      <Text>{t("live_tv.channels_load_failed")}</Text>
      <Text>{t("home.retry")}</Text>
    </TouchableOpacity>
  );

  return (
    <FlashList
      data={channels}
      keyExtractor={(channel) => channel.Id!}
      keyboardShouldPersistTaps='handled'
      onViewableItemsChanged={updateVisiblePage}
      onEndReached={() => {
        if (!lineup.isFetchNextPageError) fetchMore();
      }}
      extraData={programs}
      ListEmptyComponent={
        lineup.isError ? (
          retry(() => {
            void lineup.refetch();
          })
        ) : lineup.isPending ? (
          <ActivityIndicator />
        ) : (
          <Text className='px-4 py-3 text-neutral-400'>
            {t(
              search || favoritesOnly
                ? "live_tv.no_matching_channels"
                : "live_tv.no_channels",
            )}
          </Text>
        )
      }
      ListFooterComponent={
        lineup.isFetchNextPageError ? (
          retry(fetchMore)
        ) : lineup.isFetchingNextPage ? (
          <ActivityIndicator />
        ) : null
      }
      renderItem={({ item }) => {
        const slot = programs.get(item.Id!);
        return (
          <ChannelItem
            channel={item}
            current={slot?.current}
            next={slot?.next}
            now={now}
          />
        );
      }}
    />
  );
}

// Covered by components/livetv/liveTvChannelsPage.test.tsx.
export default function LiveTvChannelsPage() {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [submittedSearch, setSubmittedSearch] = useState("");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  useEffect(() => {
    const timer = setTimeout(
      () => setSubmittedSearch(search.trim()),
      LIVE_TV_CHANNEL_SEARCH_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [search]);

  return (
    <View className='flex-1'>
      <View className='flex-row items-center gap-2 px-4 py-2'>
        <TextInput
          accessibilityLabel={t("live_tv.search_channels")}
          placeholder={t("live_tv.search_channels")}
          placeholderTextColor={Colors.icon}
          autoCorrect={false}
          autoCapitalize='none'
          returnKeyType='search'
          value={search}
          onChangeText={setSearch}
          onSubmitEditing={() => setSubmittedSearch(search.trim())}
          className='min-h-11 flex-1 rounded-lg bg-neutral-900 px-3 text-white'
        />
        <TouchableOpacity
          onPress={() => setFavoritesOnly((value) => !value)}
          accessibilityRole='button'
          accessibilityState={{ selected: favoritesOnly }}
          accessibilityLabel={t("live_tv.favorites_only")}
          className={
            favoritesOnly
              ? "rounded-lg bg-neutral-700 p-3"
              : "rounded-lg bg-neutral-900 p-3"
          }
        >
          <Ionicons
            name={favoritesOnly ? "heart" : "heart-outline"}
            size={EPG_FAVORITE_ICON_SIZE}
            color={favoritesOnly ? Colors.primary : "white"}
          />
        </TouchableOpacity>
      </View>
      <ChannelLineup
        key={JSON.stringify([submittedSearch, favoritesOnly])}
        search={submittedSearch}
        favoritesOnly={favoritesOnly}
      />
    </View>
  );
}
