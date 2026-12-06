import type { Api } from "@jellyfin/sdk";
import type {
  BaseItemDto,
  BaseItemDtoQueryResult,
} from "@jellyfin/sdk/lib/generated-client";
import { getLibraryApi, getLiveTvApi } from "@jellyfin/sdk/lib/utils/api";
import {
  LIVE_TV_CHANNEL_PAGE_SIZE,
  LIVE_TV_CHANNEL_PROGRAM_LOOKAHEAD_MS,
} from "@/constants/LiveTVGuide";

export const getChannelPage = async ({
  api,
  userId,
  search,
  favoritesOnly,
  startIndex,
  signal,
}: {
  api: Api;
  userId: string;
  search: string;
  favoritesOnly: boolean;
  startIndex: number;
  signal?: AbortSignal;
}): Promise<BaseItemDtoQueryResult> => {
  const isNumberSearch = /^\d+(?:[.-]\d*)?$/.test(search);
  const options = {
    userId,
    isFavorite: favoritesOnly || undefined,
    enableUserData: true,
    enableImageTypes: ["Primary" as const],
    imageTypeLimit: 1,
  };
  if (search && !isNumberSearch) {
    const response = await getLibraryApi(api).getItems(
      {
        ...options,
        searchTerm: search,
        includeItemTypes: ["LiveTvChannel"],
        recursive: true,
        enableTotalRecordCount: true,
        startIndex,
        limit: LIVE_TV_CHANNEL_PAGE_SIZE,
      },
      { signal },
    );
    return response.data;
  }

  const response = await getLiveTvApi(api).getLiveTvChannels(
    {
      ...options,
      enableFavoriteSorting: true,
      addCurrentProgram: false,
      // Jellyfin has no channel-number search parameter. A number lookup
      // needs the tuner catalog, not just the page currently on screen.
      startIndex: isNumberSearch ? undefined : startIndex,
      limit: isNumberSearch ? undefined : LIVE_TV_CHANNEL_PAGE_SIZE,
    },
    { signal },
  );
  if (!isNumberSearch) return response.data;

  const items = (response.data.Items ?? []).filter(
    (item) =>
      item.ChannelNumber?.startsWith(search) || item.Name?.includes(search),
  );
  return { Items: items, TotalRecordCount: items.length };
};

export const getChannelPrograms = async (
  api: Api,
  userId: string,
  channelIds: string[],
  signal?: AbortSignal,
): Promise<BaseItemDto[]> => {
  const now = Date.now();
  const response = await getLiveTvApi(api).getPrograms(
    {
      getProgramsDto: {
        UserId: userId,
        ChannelIds: channelIds,
        MinEndDate: new Date(now).toISOString(),
        MaxStartDate: new Date(
          now + LIVE_TV_CHANNEL_PROGRAM_LOOKAHEAD_MS,
        ).toISOString(),
        EnableImages: false,
        EnableTotalRecordCount: false,
        EnableUserData: false,
      },
    },
    { signal },
  );
  return response.data.Items ?? [];
};

export const channelNowNext = (programs: BaseItemDto[], now: number) => {
  const byChannel = new Map<
    string,
    { current?: BaseItemDto; next?: BaseItemDto }
  >();
  for (const program of programs) {
    const channelId = program.ChannelId;
    const start = Date.parse(program.StartDate ?? "");
    const end = Date.parse(program.EndDate ?? "");
    if (!channelId || !(end > start) || end <= now) continue;

    const slot = byChannel.get(channelId) ?? {};
    if (start <= now) {
      if (!slot.current || start > Date.parse(slot.current.StartDate ?? "")) {
        slot.current = program;
      }
    } else if (!slot.next || start < Date.parse(slot.next.StartDate ?? "")) {
      slot.next = program;
    }
    byChannel.set(channelId, slot);
  }
  return byChannel;
};
