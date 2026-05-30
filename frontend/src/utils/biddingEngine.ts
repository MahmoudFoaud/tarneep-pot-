import type { Card, Suit, PlayerPosition, Bid } from '../types';
import { SUITS, RANKS, RANK_VALUES, groupCardsBySuit } from '../types';

export interface BiddingRecommendation {
  suggestedTricks: number;
  confidence: 'high' | 'medium' | 'low';
  reasoning: string;
  alternativeBids?: { tricks: number; reason: string }[];
}

// Calculate hand strength for bidding
function analyzeHand(hand: Card[]): {
  highCards: number; // A, K
  aces: number;
  kings: number;
  suitCounts: Record<Suit, number>;
  suitStrengths: Record<Suit, number>;
  voids: number;
  singletons: number;
} {
  const suitCounts: Record<Suit, number> = {
    spades: 0, hearts: 0, diamonds: 0, clubs: 0
  };
  const suitStrengths: Record<Suit, number> = {
    spades: 0, hearts: 0, diamonds: 0, clubs: 0
  };
  let highCards = 0;
  let aces = 0;
  let kings = 0;
  let voids = 0;
  let singletons = 0;

  for (const card of hand) {
    suitCounts[card.suit]++;
    
    const value = RANK_VALUES[card.rank];
    if (value >= 10) { // 10, J, Q, K, A
      highCards++;
      suitStrengths[card.suit] += value;
    }
    if (card.rank === 'A') aces++;
    if (card.rank === 'K') kings++;
  }
  
  // Count voids and singletons
  for (const suit of SUITS) {
    if (suitCounts[suit] === 0) voids++;
    else if (suitCounts[suit] === 1) singletons++;
  }

  return { highCards, aces, kings, suitCounts, suitStrengths, voids, singletons };
}

// Determine best trump suit based on simulation
function findBestTrump(hand: Card[]): { suit: Suit; tricks: number } {
  let bestSuit: Suit = 'spades';
  let bestTricks = 0;

  for (const suit of SUITS) {
    const tricks = simulateTricks(hand, suit);
    if (tricks > bestTricks) {
      bestTricks = tricks;
      bestSuit = suit;
    }
  }

  return { suit: bestSuit, tricks: bestTricks };
}

// Simulate tricks based on actual trick-taking potential
function simulateTricks(hand: Card[], trumpSuit: Suit): number {
  const grouped = groupCardsBySuit(hand);
  const trumps = grouped[trumpSuit].sort((a, b) => RANK_VALUES[b.rank] - RANK_VALUES[a.rank]);
  const numTrumps = trumps.length;

  let playerTricks = 0;

  // === TRUMP SUIT SIMULATION ===
  // Count "master" trumps (all higher trumps are in our hand)
  let trumpMasters = 0;
  for (let i = 0; i < trumps.length; i++) {
    const card = trumps[i];
    const higherInOurHand = i; // Higher trumps we have (since sorted desc)
    const higherTotal = 14 - RANK_VALUES[card.rank]; // Total higher trumps in deck
    const higherOutside = higherTotal - higherInOurHand;

    if (higherOutside <= 0) {
      trumpMasters++;
    }
  }

  // Masters are guaranteed winners
  playerTricks += trumpMasters;

  // Non-master trumps might win if we have length to draw out higher ones
  const nonMasterTrumps = numTrumps - trumpMasters;
  if (numTrumps >= 6) {
    playerTricks += nonMasterTrumps * 0.7;
  } else if (numTrumps >= 5) {
    playerTricks += nonMasterTrumps * 0.5;
  } else if (numTrumps >= 4) {
    playerTricks += nonMasterTrumps * 0.3;
  } else {
    playerTricks += nonMasterTrumps * 0.1;
  }

  // === NON-TRUMP SUIT SIMULATION ===
  let ruffOpportunities = 0;

  for (const suit of SUITS) {
    if (suit === trumpSuit) continue;

    const cards = grouped[suit].sort((a, b) => RANK_VALUES[b.rank] - RANK_VALUES[a.rank]);
    const count = cards.length;

    if (count === 0) {
      // Void - definite ruff opportunity
      ruffOpportunities += 1;
    } else if (count === 1) {
      // Singleton: play it, then ruff when suit is led
      ruffOpportunities += 0.8;

      // The singleton might be an Ace
      if (cards[0].rank === 'A') {
        playerTricks += 1;
      }
    } else {
      // Multiple cards
      if (cards[0].rank === 'A') {
        playerTricks += 0.95; // Ace wins (might get trumped, but rare)

        // With AK, both are winners
        if (count >= 2 && cards[1].rank === 'K') {
          playerTricks += 0.9;
        }

        // With length, might establish more winners
        if (count >= 5) {
          playerTricks += (count - 2) * 0.25;
        }
      } else if (cards[0].rank === 'K' && count >= 2) {
        // King with some length - might win if Ace is played or with partner
        playerTricks += 0.3;
      }
    }
  }

  // === RUFFING SIMULATION ===
  // Estimate trumps used for winning trump tricks
  const trumpsForWinning = Math.min(numTrumps, Math.ceil(playerTricks));
  const trumpsForRuffing = Math.max(0, numTrumps - trumpsForWinning);
  const ruffTricks = Math.min(ruffOpportunities, trumpsForRuffing);

  // Success rate depends on trump quality
  const hasHighTrump = trumps.some(t => RANK_VALUES[t.rank] >= 11);
  const ruffSuccessRate = hasHighTrump ? 0.8 : 0.6;
  playerTricks += ruffTricks * ruffSuccessRate;

  // === PARTNER CONTRIBUTION ===
  // Partner expected to contribute 1-2 tricks depending on our hand strength
  const partnerTricks = Math.max(1, 2.5 - playerTricks * 0.15);

  const totalTricks = playerTricks + partnerTricks;

  // Round to nearest integer
  const rounded = Math.round(totalTricks);

  // Most hands should bid at least 7 (weak hands pass)
  if (rounded < 4) {
    return 0; // Pass - very weak hand
  }

  // For borderline hands, suggest minimum bid
  if (rounded >= 4 && rounded < 7) {
    return 7; // Minimum bid
  }

  // Cap at 13
  return Math.min(rounded, 13);
}

export function getBiddingRecommendation(
  hand: Card[],
  previousBids: Bid[],
  currentBidder: PlayerPosition,
  isPlayerTurn: boolean
): BiddingRecommendation | null {
  if (hand.length === 0) return null;

  // If someone already bid 13 (Kabbout), bidding is over
  const hasKabbout = previousBids.some(b => b.tricks === 13);
  if (hasKabbout) {
    return {
      suggestedTricks: 0,
      confidence: 'high',
      reasoning: 'Someone bid 13 (Kabbout). Bidding is over - you cannot bid higher.',
    };
  }

  const analysis = analyzeHand(hand);
  const { highCards, aces, kings, suitCounts, suitStrengths, voids, singletons } = analysis;
  
  // Find best trump using simulation
  const bestTrump = findBestTrump(hand);
  
  // Simulate tricks
  const estimatedTricks = simulateTricks(hand, bestTrump.suit);
  
  // Get current highest bid
  const validBids = previousBids.filter(b => b.tricks > 0);
  const highestPreviousBid = validBids.length > 0
    ? Math.max(...validBids.map(b => b.tricks))
    : 6; // Below minimum bid

  // Get last bidder to see if it's teammate
  const lastBid = validBids.length > 0 ? validBids[validBids.length - 1] : null;
  const lastBidByTeammate = lastBid?.player === 'north';

  let suggestedTricks = estimatedTricks;
  
  // Enforce minimum bid of 7
  if (suggestedTricks > 0 && suggestedTricks < 7) {
    suggestedTricks = 7;
  }
  
  // If we have a very strong hand, we can bid more aggressively
  if (highCards >= 6 && aces >= 3) {
    suggestedTricks = Math.max(suggestedTricks, 9);
  }
  
  // Must bid 1 higher than current highest
  const minimumRequiredBid = Math.max(highestPreviousBid + 1, 7);
  
  // TEAM STRATEGY: Don't bid over teammate unless absolutely necessary
  if (lastBidByTeammate) {
    if (suggestedTricks < 10) {
      // Hand not strong enough to bid over teammate - pass
      return {
        suggestedTricks: 0, // Pass
        confidence: 'high',
        reasoning: `Current bid of ${highestPreviousBid} is by your teammate. Your hand is worth ${estimatedTricks} tricks. Only bid over if you have a very strong hand.`,
        alternativeBids: lastBidByTeammate && suggestedTricks >= 10
          ? [{ tricks: minimumRequiredBid, reason: 'Bid over teammate with strong hand' }]
          : []
      };
    }
  }
  
  // If our estimate is below minimum required bid, pass
  if (estimatedTricks < minimumRequiredBid - 1) {
    return {
      suggestedTricks: 0, // Pass
      confidence: 'medium',
      reasoning: `Your hand is worth about ${estimatedTricks} tricks. Current bid is ${highestPreviousBid}, you would need to bid ${minimumRequiredBid}. Consider passing.`,
      alternativeBids: [
        { tricks: minimumRequiredBid, reason: 'Aggressive bid if you think opponents are weak' }
      ]
    };
  }
  
  // Suggest minimum required bid or higher
  suggestedTricks = Math.max(suggestedTricks, minimumRequiredBid);
  
  // Cap at 13
  suggestedTricks = Math.min(suggestedTricks, 13);

  // Determine confidence
  let confidence: 'high' | 'medium' | 'low' = 'medium';
  if (aces >= 3 && highCards >= 6) confidence = 'high';
  else if (aces >= 2 && highCards >= 4) confidence = 'medium';
  else confidence = 'low';

  // Generate reasoning
  const reasoningParts: string[] = [];
  reasoningParts.push(`You have ${highCards} high cards (A, K, Q)`);
  reasoningParts.push(`${aces} Ace${aces !== 1 ? 's' : ''}, ${kings} King${kings !== 1 ? 's' : ''}`);
  reasoningParts.push(`Strongest suit is ${bestTrump.suit} with ${suitCounts[bestTrump.suit]} cards (simulated ${bestTrump.tricks} tricks)`);
  
  if (estimatedTricks >= 10) {
    reasoningParts.push('Very strong hand - consider bidding high');
  } else if (estimatedTricks >= 8) {
    reasoningParts.push('Good hand with solid trick potential');
  } else {
    reasoningParts.push('Moderate hand - bid cautiously');
  }

  const alternativeBids: { tricks: number; reason: string }[] = [];
  
  // Suggest alternative bids
  if (suggestedTricks > 7) {
    alternativeBids.push({
      tricks: suggestedTricks - 1,
      reason: 'Safer bid if opponents seem strong'
    });
  }
  if (suggestedTricks < 13) {
    alternativeBids.push({
      tricks: suggestedTricks + 1,
      reason: 'Aggressive bid to pressure opponents'
    });
  }

  return {
    suggestedTricks,
    confidence,
    reasoning: reasoningParts.join('. ') + '.',
    alternativeBids: alternativeBids.slice(0, 3)
  };
}

// Get bid description
export function getBidDescription(tricks: number): string {
  if (tricks === 0) return 'Pass';
  if (tricks === 7) return 'Minimum bid';
  if (tricks === 8) return 'Moderate bid';
  if (tricks === 9) return 'Strong bid';
  if (tricks >= 10) return 'Aggressive bid';
  return `${tricks} tricks`;
}
