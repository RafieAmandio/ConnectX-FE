import type { DiscoverySide } from '@features/auth/types/auth.types';
import { ApiError, apiFetch, getApiAccessToken } from '@shared/services/api';
import { buildApiUrl } from '@shared/services/api/config';
import { isExpoDevModeEnabled, parseBooleanEnv } from '@shared/utils/env';

import {
  mockDiscoveryCardsResponse,
  mockDiscoveryCardsResponsesByMode,
} from '../mock/discovery.mock';
import type {
  DiscoveryCardFeedInput,
  DiscoveryCardsRequest,
  DiscoveryCardsResponse,
  DiscoveryCitySearchResponse,
  DiscoveryFilterQuestionOption,
  DiscoveryFilterOptionsResponse,
  DiscoveryMode,
  DiscoverySwipeHistoryEntry,
  RewindActionRequest,
  RewindActionSuccessResponse,
  SpotlightActivationRequest,
  SpotlightActivationSuccessResponse,
  SwipeActionRequest,
  SwipeActionResponse,
} from '../types/discovery.types';

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 20;
const DEFAULT_MOCK_MODE: DiscoveryMode = 'joining_startups';

function shouldMockSuperLikeRequiresBoost() {
  const envValue = parseBooleanEnv(process.env.EXPO_PUBLIC_MOCK_SUPERLIKE_NO_BOOST);

  if (envValue !== null) {
    return envValue;
  }

  return false;
}

type MockRewindMode = 'success' | 'premium_required' | 'not_available';

function getMockRewindMode(): MockRewindMode | null {
  const normalized = process.env.EXPO_PUBLIC_MOCK_DISCOVERY_REWIND_RESPONSE?.trim().toLowerCase();

  if (
    normalized === 'success' ||
    normalized === 'premium_required' ||
    normalized === 'not_available'
  ) {
    return normalized;
  }

  return null;
}

function resolveMockMode(request?: Omit<DiscoveryCardsRequest, 'pagination'>) {
  return request?.context?.mode ?? DEFAULT_MOCK_MODE;
}

export function getMockDiscoveryCardsResponse(
  limit = DEFAULT_LIMIT,
  cursor?: string,
  request?: Omit<DiscoveryCardsRequest, 'pagination'>
) {
  const response = mockDiscoveryCardsResponsesByMode[resolveMockMode(request)] ?? mockDiscoveryCardsResponse;
  const items = response.data.items;
  const startIndex = cursor ? Number.parseInt(cursor, 10) || 0 : 0;
  const normalizedStartIndex = Math.max(0, startIndex);
  const endIndex = Math.min(items.length, normalizedStartIndex + normalizeLimit(limit));
  const nextCursor = endIndex < items.length ? String(endIndex) : null;

  return {
    ...response,
    data: {
      ...response.data,
      items: items.slice(normalizedStartIndex, endIndex),
      nextCursor,
      hasMore: nextCursor !== null,
    },
  } satisfies DiscoveryCardsResponse;
}

export function isDiscoveryCardsMockEnabled() {
  return parseBooleanEnv(process.env.EXPO_PUBLIC_MOCK_DISCOVERY_CARDS) ?? false;
}

export function isMergeMockDiscoveryCardsEnabled() {
  return parseBooleanEnv(process.env.EXPO_PUBLIC_MERGE_MOCK_DISCOVERY_CARDS) ?? false;
}

export const DISCOVERY_API = {
  CARDS: '/api/v1/discovery/cards',
  CITIES_SEARCH: '/api/v1/discovery/cities/search',
  FILTER_OPTIONS: '/api/v1/discovery/filter-options',
  ACTION: (targetId: string) => `/api/v1/discovery/cards/${targetId}/action`,
  REWIND: '/api/v1/discovery/swipes/rewind',
} as const;

function normalizeLimit(limit?: number) {
  if (!limit || Number.isNaN(limit)) {
    return DEFAULT_LIMIT;
  }

  return Math.max(1, Math.min(MAX_LIMIT, Math.trunc(limit)));
}

function buildDiscoveryCardsPayload({
  cursor,
  limit,
  request,
}: DiscoveryCardFeedInput = {}): DiscoveryCardsRequest {
  const payload: DiscoveryCardsRequest = {};

  if (request?.context && Object.keys(request.context).length > 0) {
    payload.context = request.context;
  }

  if (request?.filters && Object.keys(request.filters).length > 0) {
    payload.filters = request.filters;
  }

  if (request?.includeBelowMinimum) {
    payload.includeBelowMinimum = true;
  }

  payload.pagination = {
    limit: normalizeLimit(limit),
  };

  if (cursor) {
    payload.pagination.cursor = cursor;
  }

  return payload;
}

function maskToken(token: string | null) {
  if (!token) {
    return null;
  }

  if (token.length <= 12) {
    return `${token.slice(0, 4)}...`;
  }

  return `${token.slice(0, 6)}...${token.slice(-6)}`;
}

function summarizeDiscoveryCardsResponse(response: DiscoveryCardsResponse) {
  return {
    hasMore: response.data.hasMore,
    itemCount: response.data.items.length,
    message: response.message,
    nextCursor: response.data.nextCursor,
    success: response.success,
  };
}

function summarizeDiscoveryCardsError(error: unknown) {
  if (error instanceof ApiError) {
    const payload =
      error.payload && typeof error.payload === 'object' ? error.payload : null;
    const errorPayload =
      payload && 'error' in payload && payload.error && typeof payload.error === 'object'
        ? payload.error
        : null;

    return {
      message: error.message,
      payloadMessage:
        payload && 'message' in payload && typeof payload.message === 'string'
          ? payload.message
          : null,
      status: error.status,
      success:
        payload && 'success' in payload && typeof payload.success === 'boolean'
          ? payload.success
          : false,
      error: errorPayload,
    };
  }

  return {
    message: error instanceof Error ? error.message : 'Unknown discovery cards error.',
    status: null,
    success: false,
  };
}

export async function fetchDiscoveryCards(input: DiscoveryCardFeedInput = {}) {
  const payload = buildDiscoveryCardsPayload(input);
  const token = await getApiAccessToken();
  const requestLog = {
    body: payload,
    hasToken: Boolean(token),
    method: 'POST',
    tokenPreview: maskToken(token),
    url: buildApiUrl(DISCOVERY_API.CARDS),
  };

  if (isExpoDevModeEnabled()) {
    console.log('[Discovery] fetch cards request', JSON.stringify(requestLog, null, 2));
  }

  if (isDiscoveryCardsMockEnabled()) {
    console.log(
      '[Discovery] fetch cards using mock; backend API was not called',
      JSON.stringify(requestLog, null, 2)
    );
    const mockResponse = getMockDiscoveryCardsResponse(input.limit, input.cursor, input.request);

    console.log(
      '[Discovery] generate candidate result',
      JSON.stringify(
        {
          request: payload,
          response: summarizeDiscoveryCardsResponse(mockResponse),
          source: 'mock',
        },
        null,
        2
      )
    );

    return mockResponse;
  }

  console.log('[Discovery] fetch cards using api', JSON.stringify(requestLog, null, 2));
  let response: DiscoveryCardsResponse;

  try {
    response = await apiFetch<DiscoveryCardsResponse>(DISCOVERY_API.CARDS, {
      body: payload as unknown as BodyInit,
      method: 'POST',
    });
  } catch (error) {
    console.log(
      '[Discovery] generate candidate result',
      JSON.stringify(
        {
          error: summarizeDiscoveryCardsError(error),
          request: payload,
          source: 'api',
        },
        null,
        2
      )
    );

    throw error;
  }

  console.log(response, 'erspones'
  );

  return response;
}

export async function fetchDiscoveryFilterOptions(mode: DiscoveryMode) {
  if (isExpoDevModeEnabled()) {
    console.log('[Discovery] fetch filter options mode', mode);
  }

  const response = await apiFetch<DiscoveryFilterOptionsResponse>(
    `${DISCOVERY_API.FILTER_OPTIONS}?mode=${encodeURIComponent(mode)}`
  );

  if (isExpoDevModeEnabled()) {
    console.log('[Discovery] fetch filter options source', {
      cityOptionCount: response.data.city?.options.length ?? 0,
      mode,
      source: 'api',
    });
  }

  return response;
}

function normalizeDiscoveryCitySearchOptions(
  response: DiscoveryCitySearchResponse
): DiscoveryFilterQuestionOption[] {
  if (Array.isArray(response)) {
    return response;
  }

  return response.data?.options ?? response.options ?? [];
}

export async function searchDiscoveryCities({
  query,
  signal,
}: {
  query: string;
  signal?: AbortSignal;
}) {
  const params = new URLSearchParams({
    q: query,
  });
  const response = await apiFetch<DiscoveryCitySearchResponse>(
    `${DISCOVERY_API.CITIES_SEARCH}?${params.toString()}`,
    { signal }
  );

  return normalizeDiscoveryCitySearchOptions(response);
}

export async function postSwipeAction(targetId: string, payload: SwipeActionRequest) {
  if (isExpoDevModeEnabled() && payload.action === 'super_like' && shouldMockSuperLikeRequiresBoost()) {

    throw new ApiError('No boosts remaining.', 409, {
      success: false,
      message: 'No boosts remaining.',
      error: {
        code: 'DISCOVERY_SUPER_LIKE_REQUIRES_BOOST',
        details: {
          id: targetId,
          targetId,
          action: 'super_like',
          requiredConsumable: 'boost',
          remaining: 0,
        },
      },
    });
  }

  try {
    const response = await apiFetch<SwipeActionResponse>(DISCOVERY_API.ACTION(targetId), {
      body: payload as unknown as BodyInit,
      method: 'POST',
    });

    console.log('[Discovery] swipe action api response', JSON.stringify({
      payload,
      response,
      targetId,
    }, null, 2));

    return response;
  } catch (error) {
    console.log('[Discovery] swipe action api error', JSON.stringify({
      error:
        error instanceof ApiError
          ? {
            message: error.message,
            payload: error.payload,
            status: error.status,
          }
          : error instanceof Error
            ? {
              message: error.message,
              name: error.name,
            }
            : error,
      payload,
      targetId,
    }, null, 2));

    throw error;
  }
}

export async function postRewindAction(
  payload: RewindActionRequest = {},
  options?: {
    mockHistoryEntry?: DiscoverySwipeHistoryEntry | null;
  }
) {
  const mockMode = isExpoDevModeEnabled() ? getMockRewindMode() : null;

  if (mockMode) {
    if (mockMode === 'premium_required') {
      throw new ApiError('ConnectX Pro is required to rewind your last swipe.', 403, {
        success: false,
        message: 'ConnectX Pro is required to rewind your last swipe.',
        error: {
          code: 'DISCOVERY_REWIND_PREMIUM_REQUIRED',
          details: {
            requiredEntitlement: 'pro',
          },
        },
      });
    }

    const historyEntry = options?.mockHistoryEntry;

    if (mockMode === 'not_available' || !historyEntry) {
      throw new ApiError('No swipe is available to rewind right now.', 409, {
        success: false,
        message: 'No swipe is available to rewind right now.',
        error: {
          code: 'DISCOVERY_REWIND_NOT_AVAILABLE',
          details: {
            id: historyEntry?.card.id ?? null,
            profileId:
              historyEntry?.card.entityType === 'profile' ? historyEntry.card.profileId : null,
            rewoundAction: historyEntry?.action ?? null,
            reason: 'EMPTY_HISTORY',
          },
        },
      });
    }

    return {
      success: true,
      message: 'Last swipe rewound.',
      data: {
        id: historyEntry.card.id,
        profileId: historyEntry.card.entityType === 'profile' ? historyEntry.card.profileId : null,
        rewoundAction: historyEntry.action,
        card: historyEntry.card,
      },
    } satisfies RewindActionSuccessResponse;
  }

  return apiFetch<RewindActionSuccessResponse>(DISCOVERY_API.REWIND, {
    body: payload as unknown as BodyInit,
    method: 'POST',
  });
}


// Switches the active side to one the person already onboarded for (#156); 409
// DISCOVERY_ONBOARDING_REQUIRED when they never did.
export async function switchActiveDiscoverySide(mode: DiscoverySide) {
  return apiFetch<unknown>('/api/v1/me/mode', {
    body: { mode } as unknown as BodyInit,
    method: 'POST',
  });
}
