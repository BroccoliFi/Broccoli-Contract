# 🥦 Broccoli Staking Contract

A Solana smart contract for staking pump.fun memecoins and earning SOL rewards from creator fees.

## Overview

Broccoli enables users to stake their pump.fun tokens and earn a share of the creator fees generated from trading activity. The protocol distributes SOL rewards proportionally to stakers based on their share of the total staked amount.

## Features

- **Stake pump.fun Tokens** - Lock your tokens to earn rewards
- **Earn SOL Rewards** - Receive SOL from creator fee distributions
- **Unstake Anytime** - No lock-up periods, withdraw whenever you want
- **Claim Rewards** - Harvest your accumulated SOL rewards
- **Token-2022 Compatible** - Works with pump.fun's Token Extensions

## Deployed Addresses (Mainnet)

| Account | Address |
|---------|---------|
| **Program ID** | `7WgAsZ8AyqSRMeS2ZUq6qv1xbtGtgznLQesZJPHKeVaQ` |
| **BROCCOLI Staking Pool** | `HYgKMjQCesZK8H1aKvCHxcqFQmmNhVHpi4wcovCJDSZM` |
| **Pool Vault** | `85u4BDooorEHXiFdsznR5Gjpfyxp3WmY5N4hcP6uRwsc` |
| **Reward Vault** | `FEHN2GcfKjYei3CyJrK783a8RA7Rv97a9wusXbnqUVdU` |

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                     Staking Pool (per token)                 │
│  - Token mint                                                │
│  - Total staked                                              │
│  - Total stakers                                             │
│  - Rewards per token (accumulated)                           │
└─────────────────────────────────────────────────────────────┘
        │                                    │
        ▼                                    ▼
┌───────────────────┐              ┌───────────────────┐
│    Pool Vault     │              │   Reward Vault    │
│  (Token Account)  │              │   (SOL Account)   │
│  Holds staked     │              │  Holds SOL for    │
│  tokens           │              │  distribution     │
└───────────────────┘              └───────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                     User Stake (per user)                    │
│  - Staked amount                                             │
│  - Pending rewards                                           │
│  - Rewards per token paid                                    │
│  - Total claimed                                             │
└─────────────────────────────────────────────────────────────┘
```

## User Instructions

| Instruction | Description |
|-------------|-------------|
| `stake_tokens` | Stake tokens into the pool |
| `unstake_tokens` | Withdraw staked tokens |
| `claim_rewards` | Claim accumulated SOL rewards |

## Integration

### TypeScript/JavaScript

```typescript
import { Program, AnchorProvider } from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import { IDL } from "./idl/broccoli_contract";

const PROGRAM_ID = new PublicKey("7WgAsZ8AyqSRMeS2ZUq6qv1xbtGtgznLQesZJPHKeVaQ");

// Create program instance
const program = new Program(IDL, provider);

// Stake tokens
await program.methods
  .stakeTokens(new BN(amount))
  .accounts({
    globalPool,
    stakingPool,
    userStake,
    tokenMint,
    poolVault,
    userTokenAccount,
    user: wallet.publicKey,
    tokenProgram: TOKEN_2022_PROGRAM_ID, // Use Token-2022 for pump.fun tokens
    systemProgram: SystemProgram.programId,
  })
  .rpc();
```

### Deriving PDAs

```typescript
const [stakingPool] = PublicKey.findProgramAddressSync(
  [Buffer.from("staking_pool"), tokenMint.toBuffer()],
  PROGRAM_ID
);

const [poolVault] = PublicKey.findProgramAddressSync(
  [Buffer.from("pool_vault"), tokenMint.toBuffer()],
  PROGRAM_ID
);

const [rewardVault] = PublicKey.findProgramAddressSync(
  [Buffer.from("reward_vault"), tokenMint.toBuffer()],
  PROGRAM_ID
);

const [userStake] = PublicKey.findProgramAddressSync(
  [Buffer.from("user_stake"), stakingPool.toBuffer(), userPubkey.toBuffer()],
  PROGRAM_ID
);
```

## Reward Distribution

Rewards are distributed proportionally based on staked amount:

```
userReward = (userStake / totalStaked) * distributedAmount
```

The contract uses a "rewards per token" accumulator pattern for gas-efficient distribution:

1. When rewards are distributed, `rewards_per_token` increases
2. Each user's pending rewards = `stakedAmount * (current_rpt - user_rpt_paid)`
3. When user stakes/unstakes/claims, their `rpt_paid` is updated

## Events

The contract emits events for indexing:

| Event | Fields |
|-------|--------|
| `StakeEvent` | user, pool, amount, timestamp |
| `UnstakeEvent` | user, pool, amount, timestamp |
| `ClaimEvent` | user, pool, amount, timestamp |

## Error Codes

| Error | Description |
|-------|-------------|
| `AmountTooSmall` | Amount below minimum stake |
| `InsufficientStake` | Not enough staked to unstake |
| `NoRewardsToClaim` | No pending rewards |

## Building

### Prerequisites

- [Rust](https://rustup.rs/) (1.75+)
- [Solana CLI](https://docs.solana.com/cli/install-solana-cli-tools) (1.18+)
- [Anchor](https://www.anchor-lang.com/docs/installation) (0.30+)

### Build

```bash
anchor build
```

This generates:
- `target/deploy/broccoli_contract.so` - The compiled program
- `target/idl/broccoli_contract.json` - The IDL for client integration
- `target/types/broccoli_contract.ts` - TypeScript types

## License

MIT License

---

Built with 🥦 by the Broccoli team
