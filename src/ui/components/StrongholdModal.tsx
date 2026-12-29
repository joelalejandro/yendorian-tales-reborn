import { useState } from 'preact/hooks';
import type { PartyState, WorldProgressState } from '../../engine/types';
import {
  MAX_STRONGHOLD_PARCELS,
  MAX_STRONGHOLD_TIER,
  STRONGHOLD_TRADERS,
  collectStrongholdBenefits,
  getNextParcelCost,
  getNextTierCost,
  getStrongholdState,
  purchaseStrongholdParcel,
  recruitStrongholdTrader,
  upgradeStrongholdTier,
} from '../../engine/stronghold';

export interface StrongholdModalProps {
  party: PartyState;
  world: WorldProgressState;
  onUpdate: (next: { party: PartyState; world?: WorldProgressState; message?: string }) => void;
  onClose: () => void;
}

export function StrongholdModal({ party, world, onUpdate, onClose }: StrongholdModalProps) {
  const [status, setStatus] = useState('Develop your Stronghold in Thaine to attract master traders and recurring income.');
  const sh = getStrongholdState(world);

  const parcelCost = getNextParcelCost(sh.parcels);
  const tierCost = getNextTierCost(sh.tier);

  return (
    <div class="gambling-panel" data-testid="stronghold-panel">
      <div class="journal-summary">
        <strong>
          {sh.tierName} (Tier {sh.tier}/{MAX_STRONGHOLD_TIER})
        </strong>
        <p class="journal-next-objective">
          Land Parcels: <strong>{sh.parcels}/{MAX_STRONGHOLD_PARCELS}</strong> · Purse:{' '}
          <strong>{party.gold}g</strong> · Merchant Discount: <strong>{sh.discountPct}%</strong> ·
          Tribute: <strong>{sh.recurringGoldIncome}g / +{sh.recurringNuoreIncome} Nuore</strong>
        </p>
      </div>

      <div class="store-grid">
        <button
          type="button"
          class="btn btn-primary btn-sm"
          data-testid="stronghold-buy-parcel-btn"
          disabled={sh.parcels >= MAX_STRONGHOLD_PARCELS}
          onClick={() => {
            const res = purchaseStrongholdParcel(party, world);
            setStatus(res.message);
            if (res.purchased) onUpdate({ party: res.party, world: res.world, message: res.message });
          }}
        >
          {sh.parcels >= MAX_STRONGHOLD_PARCELS
            ? 'All Parcels Owned'
            : `Buy Land Parcel #${sh.parcels + 1} (${parcelCost}g)`}
        </button>

        <button
          type="button"
          class="btn btn-secondary btn-sm"
          data-testid="stronghold-upgrade-btn"
          disabled={sh.parcels <= 0 || sh.tier >= MAX_STRONGHOLD_TIER}
          onClick={() => {
            const res = upgradeStrongholdTier(party, world);
            setStatus(res.message);
            if (res.upgraded) onUpdate({ party: res.party, world: res.world, message: res.message });
          }}
        >
          {sh.tier >= MAX_STRONGHOLD_TIER
            ? 'Max Tier Reached'
            : `Upgrade Stronghold (${tierCost}g)`}
        </button>

        <button
          type="button"
          class="btn btn-secondary btn-sm"
          data-testid="stronghold-collect-btn"
          disabled={sh.parcels <= 0}
          onClick={() => {
            const res = collectStrongholdBenefits(party, world);
            setStatus(res.message);
            onUpdate({ party: res.party, message: res.message });
          }}
        >
          Collect Tribute &amp; Benefits
        </button>
      </div>

      <section class="journal-section" aria-label="Resident Specialists">
        <h3>Resident Specialists ({sh.traders.length}/{STRONGHOLD_TRADERS.length})</h3>
        <ul class="journal-milestone-list">
          {STRONGHOLD_TRADERS.map((trader) => {
            const recruited = sh.traders.includes(trader.id);
            return (
              <li
                key={trader.id}
                class={`journal-milestone ${recruited ? 'is-done' : ''}`}
                data-testid={`stronghold-trader-${trader.id}`}
              >
                <div>
                  <strong>{trader.name}</strong> (Requires Tier {trader.requiredTier})
                  <div class="milestone-desc">{trader.benefit}</div>
                </div>
                <button
                  type="button"
                  class="btn btn-xs btn-secondary"
                  data-testid={`stronghold-recruit-${trader.id}`}
                  disabled={recruited || sh.tier < trader.requiredTier}
                  onClick={() => {
                    const res = recruitStrongholdTrader(party, world, trader.id);
                    setStatus(res.message);
                    if (res.recruited) {
                      onUpdate({ party: res.party, world: res.world, message: res.message });
                    }
                  }}
                >
                  {recruited ? 'Resident' : `Recruit (${trader.recruitCost}g)`}
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <p class="gambling-result" data-testid="stronghold-status" aria-live="polite">
        {status}
      </p>

      <div class="gambling-actions">
        <button type="button" class="btn btn-ghost" data-testid="stronghold-close-btn" onClick={onClose}>
          Leave Stronghold
        </button>
      </div>
    </div>
  );
}
