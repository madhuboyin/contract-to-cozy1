/**
 * Service Provider Discovery & Booking Status in Ask (P0 Phase 3).
 *
 * Connects Ask Cozy directly to C2C's canonical ProviderService and
 * BookingService so homeowners can move seamlessly from diagnosing a home
 * issue to finding local verified pros, checking their upcoming bookings, and
 * opening the provider's booking page with property context pre-attached.
 */
import { ServiceCategory } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { ProviderService } from '../../provider.service';
import { BookingService } from '../../booking.service';
import type { AskOperationResult } from '../askOperationRegistry';

const PROVIDER_SEARCH_PATTERN = /\b(?:find|search|show|recommend|suggest|need|looking for|hire|book|get)\b.{0,45}\b(?:pro|pros|provider|providers|contractor|contractors|technician|tech|plumber|plumbers|electrician|electricians|hvac|roofer|roofers|handyman|handymen|painter|painters|landscaper|landscapers|cleaner|cleaners|inspector|inspectors|appliance\s+repair|gutter|mold|solar|flooring)\b|\bwho\s+can\s+(?:fix|repair|install|inspect|service|replace)\b/i;

const BOOKING_STATUS_PATTERN = /\b(?:my|our|upcoming|scheduled|active|open|past|recent)\s+(?:service\s+)?(?:bookings?|appointments?)\b|\b(?:what|which|show|list|check)\b.{0,30}\b(?:bookings?|service\s+appointments?)\b|\bstatus\s+of\s+my\s+(?:booking|appointment)\b/i;

const TRADE_CATEGORY_RULES: ReadonlyArray<{ pattern: RegExp; category: ServiceCategory; label: string }> = [
  { pattern: /\b(?:water\s+heater)\b/i, category: ServiceCategory.WATER_HEATER, label: 'Water Heater' },
  { pattern: /\b(?:plumb\w*|leak\w*|pipe|pipes|faucet|drain|toilet|sump\s+pump)\b/i, category: ServiceCategory.PLUMBING, label: 'Plumbing' },
  { pattern: /\b(?:hvac|furnace|air\s+condition\w*|a\/?c\b|heat\s+pump|boiler|thermostat|heating|cooling)\b/i, category: ServiceCategory.HVAC, label: 'HVAC' },
  { pattern: /\b(?:electri\w*|outlet|breaker|panel|wiring|lighting)\b/i, category: ServiceCategory.ELECTRICAL, label: 'Electrical' },
  { pattern: /\b(?:roof\w*|shingle|flashing)\b/i, category: ServiceCategory.ROOFING, label: 'Roofing' },
  { pattern: /\b(?:gutter|downspout)\b/i, category: ServiceCategory.GUTTERS, label: 'Gutters' },
  { pattern: /\b(?:dishwasher|fridge|refrigerator|washer|dryer|oven|stove|range|microwave|appliance)\b/i, category: ServiceCategory.APPLIANCE_REPAIR, label: 'Appliance Repair' },
  { pattern: /\b(?:mold|mildew|remediat\w*)\b/i, category: ServiceCategory.MOLD_REMEDIATION, label: 'Mold Remediation' },
  { pattern: /\b(?:paint\w*)\b/i, category: ServiceCategory.PAINTING, label: 'Painting' },
  { pattern: /\b(?:floor\w*|hardwood|tile|carpet)\b/i, category: ServiceCategory.FLOORING, label: 'Flooring' },
  { pattern: /\b(?:landscap\w*|lawn|yard|tree|drainage)\b/i, category: ServiceCategory.LANDSCAPING, label: 'Landscaping' },
  { pattern: /\b(?:solar)\b/i, category: ServiceCategory.SOLAR, label: 'Solar' },
  { pattern: /\b(?:inspect\w*)\b/i, category: ServiceCategory.INSPECTION, label: 'Inspection' },
  { pattern: /\b(?:clean\w*)\b/i, category: ServiceCategory.CLEANING, label: 'Cleaning' },
  { pattern: /\b(?:handyman|handymen|general\s+repair)\b/i, category: ServiceCategory.HANDYMAN, label: 'Handyman' },
];

export function detectServiceCategoryFromMessage(message: string): { category: ServiceCategory; label: string } | null {
  for (const rule of TRADE_CATEGORY_RULES) {
    if (rule.pattern.test(message)) return { category: rule.category, label: rule.label };
  }
  return null;
}

export async function tryProviderOrBookingResult(input: {
  userId: string;
  propertyId?: string | null;
  message: string;
}): Promise<AskOperationResult | null> {
  const { userId, propertyId, message } = input;

  if (BOOKING_STATUS_PATTERN.test(message)) {
    const result = await BookingService.listBookings(userId, 'HOMEOWNER', {
      propertyId: propertyId ?? undefined,
      page: 1,
      limit: 12,
      sortBy: 'scheduledDate',
      sortOrder: 'asc',
    });
    const bookings = result.bookings ?? [];
    if (bookings.length === 0) {
      return {
        status: 'ANSWERED',
        blocks: [
          {
            type: 'SUMMARY',
            id: 'booking-status-empty',
            title: 'Your service bookings',
            body: 'You haven’t scheduled any service bookings for this home yet. Ask Cozy to find a local pro whenever you’re ready to book.',
            tone: 'DEFAULT',
            actions: [{
              id: 'ask-find-local-pro',
              label: 'Find a local pro',
              message: 'Find an HVAC technician near me',
              operationId: 'GROUNDED_GUIDANCE',
              interactionType: 'START_WORKFLOW',
              style: 'SECONDARY',
            }],
          },
          {
            type: 'EVIDENCE',
            id: 'booking-status-evidence',
            title: 'Source used',
            items: [{ label: 'Service Bookings', source: 'ContractToCozy Bookings', observedAt: new Date().toISOString() }],
          },
        ],
        suggestions: ['Find an HVAC technician near me', 'Find a plumber near me'],
      };
    }

    const activeCount = bookings.filter((b) => ['PENDING', 'CONFIRMED', 'IN_PROGRESS'].includes(String(b.status))).length;
    return {
      status: 'ANSWERED',
      blocks: [
        {
          type: 'SUMMARY',
          id: 'booking-status-summary',
          title: `${bookings.length} service booking${bookings.length === 1 ? '' : 's'}`,
          body: activeCount > 0
            ? `You have ${activeCount} active or upcoming booking${activeCount === 1 ? '' : 's'}. Open any booking below to view details or reschedule.`
            : 'Here are your recorded service bookings for this home.',
          tone: 'DEFAULT',
          actions: [],
        },
        {
          type: 'GROUPED_LIST',
          id: 'booking-results',
          title: 'Your bookings',
          description: null,
          filters: [],
          actions: [{
            id: 'view-all-bookings',
            label: 'View all bookings',
            href: '/dashboard/bookings',
            style: 'SECONDARY',
          }],
          sections: [{
            id: 'bookings',
            title: 'Bookings',
            count: bookings.length,
            items: bookings.map((booking) => {
              const scheduled = booking.scheduledDate ? new Date(booking.scheduledDate).toISOString().slice(0, 10) : 'Date TBD';
              const categoryLabel = String(booking.category).replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
              return {
                id: booking.id,
                title: booking.provider?.businessName || `${categoryLabel} service`,
                description: null,
                entityType: 'BOOKING',
                meta: [categoryLabel, scheduled, `#${booking.bookingNumber}`],
                status: String(booking.status),
                tone: ['CONFIRMED', 'COMPLETED'].includes(String(booking.status)) ? 'POSITIVE' as const : 'DEFAULT' as const,
                href: `/dashboard/bookings/${booking.id}`,
                actions: [],
              };
            }),
          }],
        },
      ],
      suggestions: ['Find a local pro', 'What maintenance is due soon?'],
    };
  }

  if (PROVIDER_SEARCH_PATTERN.test(message)) {
    const matchedTrade = detectServiceCategoryFromMessage(message);
    const property = propertyId
      ? await prisma.property.findFirst({ where: { id: propertyId }, select: { id: true, zipCode: true, city: true, state: true } })
      : null;

    const US_STATE_CODES: Record<string, string> = {
      ALABAMA: 'AL', ALASKA: 'AK', ARIZONA: 'AZ', ARKANSAS: 'AR', CALIFORNIA: 'CA',
      COLORADO: 'CO', CONNECTICUT: 'CT', DELAWARE: 'DE', 'DISTRICT OF COLUMBIA': 'DC',
      FLORIDA: 'FL', GEORGIA: 'GA', HAWAII: 'HI', IDAHO: 'ID', ILLINOIS: 'IL',
      INDIANA: 'IN', IOWA: 'IA', KANSAS: 'KS', KENTUCKY: 'KY', LOUISIANA: 'LA',
      MAINE: 'ME', MARYLAND: 'MD', MASSACHUSETTS: 'MA', MICHIGAN: 'MI', MINNESOTA: 'MN',
      MISSISSIPPI: 'MS', MISSOURI: 'MO', MONTANA: 'MT', NEBRASKA: 'NE', NEVADA: 'NV',
      'NEW HAMPSHIRE': 'NH', 'NEW JERSEY': 'NJ', 'NEW MEXICO': 'NM', 'NEW YORK': 'NY',
      'NORTH CAROLINA': 'NC', 'NORTH DAKOTA': 'ND', OHIO: 'OH', OKLAHOMA: 'OK',
      OREGON: 'OR', PENNSYLVANIA: 'PA', 'RHODE ISLAND': 'RI', 'SOUTH CAROLINA': 'SC',
      'SOUTH DAKOTA': 'SD', TENNESSEE: 'TN', TEXAS: 'TX', UTAH: 'UT', VERMONT: 'VT',
      VIRGINIA: 'VA', WASHINGTON: 'WA', 'WEST VIRGINIA': 'WV', WISCONSIN: 'WI', WYOMING: 'WY',
    };
    const normalizeUsState = (value?: string | null): string | null => {
      const cleaned = value?.trim().toUpperCase();
      if (!cleaned) return null;
      if (cleaned.length === 2) return cleaned;
      return US_STATE_CODES[cleaned] ?? cleaned;
    };
    const propertyStateCode = normalizeUsState(property?.state);

    const searchResult = await ProviderService.searchProviders({
      propertyId: property?.id,
      zipCode: property?.zipCode && /^\d{5}$/.test(property.zipCode) ? property.zipCode : undefined,
      city: property?.city ?? undefined,
      state: propertyStateCode && propertyStateCode.length === 2 ? propertyStateCode : undefined,
      category: matchedTrade?.category,
      radius: 25,
      sortBy: 'rating',
      sortOrder: 'desc',
      page: 1,
      limit: 8,
    }, userId);

    const rawProviders = searchResult.providers ?? [];
    // Never present out-of-state providers as "near your home" even if distance is missing or defaulted.
    const providers = propertyStateCode
      ? rawProviders.filter((provider) => {
          const providerStateCode = normalizeUsState(provider.user.address?.state);
          if (providerStateCode) return providerStateCode === propertyStateCode;
          return typeof provider.distance === 'number' && provider.distance > 0 && provider.distance <= 35;
        })
      : rawProviders;
    const tradeLabel = matchedTrade?.label ?? 'Service';
    const locationLabel = property?.city && property?.state ? `${property.city}, ${property.state}` : property?.city || property?.state || null;
    const marketplaceHref = `/dashboard/providers${matchedTrade ? `?category=${matchedTrade.category}${propertyId ? `&propertyId=${propertyId}` : ''}` : propertyId ? `?propertyId=${propertyId}` : ''}`;

    if (providers.length === 0) {
      return {
        status: 'ANSWERED',
        blocks: [
          {
            type: 'SUMMARY',
            id: 'provider-search-empty',
            title: `${tradeLabel} providers${locationLabel ? ` near ${locationLabel}` : ' near your home'}`,
            body: `We didn’t find matching ${tradeLabel.toLowerCase()} providers serving ${locationLabel ?? 'your area'} yet. You can check another trade or review your warranty coverage first.`,
            tone: 'DEFAULT',
            actions: [{
              id: 'ask-browse-other-trades',
              label: 'Check my warranties first',
              message: 'What warranties do I have?',
              operationId: 'WARRANTY_STATUS',
              interactionType: 'START_WORKFLOW',
              style: 'SECONDARY',
            }],
          },
          {
            type: 'EVIDENCE',
            id: 'provider-search-evidence',
            title: 'Source used',
            items: [{ label: 'Provider Marketplace', source: 'ContractToCozy Providers', observedAt: new Date().toISOString() }],
          },
        ],
        suggestions: ['Check my warranties first', 'Show my upcoming bookings'],
      };
    }

    return {
      status: 'ANSWERED',
      blocks: [
        {
          type: 'SUMMARY',
          id: 'provider-search-summary',
          title: `${providers.length} ${tradeLabel.toLowerCase()} pro${providers.length === 1 ? '' : 's'} near your home`,
          body: `Ranked by rating${property?.city ? ` near ${property.city}, ${property.state}` : ''}. Open any provider to review services and book.`,
          tone: 'DEFAULT',
          actions: [],
        },
        {
          type: 'GROUPED_LIST',
          id: 'provider-search-results',
          title: `${tradeLabel} providers`,
          description: null,
          filters: [],
          actions: [{
            id: 'open-provider-marketplace',
            label: 'Browse full marketplace',
            href: marketplaceHref,
            style: 'SECONDARY',
          }],
          sections: [{
            id: 'providers',
            title: 'Matching providers',
            count: searchResult.pagination.total,
            items: providers.map((provider) => {
              const rating = provider.averageRating > 0 ? `${provider.averageRating.toFixed(1)}★ (${provider.totalReviews})` : 'New provider';
              const dist = typeof provider.distance === 'number' ? `${provider.distance.toFixed(1)} mi` : provider.user.address ? `${provider.user.address.city}, ${provider.user.address.state}` : null;
              const isVerified = matchedTrade
                ? provider.verifiedCategories.includes(matchedTrade.category)
                : provider.verifiedCategories.length > 0;
              return {
                id: provider.id,
                title: provider.businessName,
                description: null,
                entityType: 'PROVIDER',
                meta: [rating, dist, isVerified ? 'Verified Pro' : null].filter((m): m is string => Boolean(m)),
                status: isVerified ? 'VERIFIED' : null,
                tone: isVerified ? 'POSITIVE' as const : 'DEFAULT' as const,
                href: `/dashboard/providers/${provider.id}${propertyId ? `?propertyId=${propertyId}` : ''}`,
                actions: [],
              };
            }),
          }],
        },
      ],
      suggestions: ['Show my upcoming bookings', 'Check if my warranty covers this'],
    };
  }

  return null;
}
