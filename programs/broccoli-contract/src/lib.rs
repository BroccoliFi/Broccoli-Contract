use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface, TransferChecked, transfer_checked};

declare_id!("7WgAsZ8AyqSRMeS2ZUq6qv1xbtGtgznLQesZJPHKeVaQ");

#[cfg(not(feature = "no-entrypoint"))]
use solana_security_txt::security_txt;

#[cfg(not(feature = "no-entrypoint"))]
security_txt! {
    // Required fields
    name: "Broccoli Staking",
    project_url: "https://stake-broccoli.fun",
    contacts: "email:security@stake-broccoli.fun",
    policy: "https://stake-broccoli.fun/security-policy",
    
    // Optional fields
    preferred_languages: "en",
    source_code: "https://github.com/BroccoliFi/broccoli-contract",
    source_release: "v0.1.0",
    auditors: "Pending Audit",
    acknowledgements: "Thank you to all security researchers who help keep Broccoli safe! 🥦"
}

// ============================================================================
// BROCCOLI STAKING PROGRAM 🥦
// ============================================================================
// This smart contract allows users to:
// 1. Stake pump.fun memecoins into a pool
// 2. Earn SOL rewards from creator fee distributions
// 3. Unstake their tokens at any time
// 4. Claim accumulated SOL rewards
// ============================================================================

#[program]
pub mod broccoli_contract {
    use super::*;

    // ========================================================================
    // INITIALIZE GLOBAL POOL
    // ========================================================================
    pub fn initialize_global_pool(
        ctx: Context<InitializeGlobalPool>,
        reward_rate_bps: u16,
        min_stake_amount: u64,
    ) -> Result<()> {
        let global_pool = &mut ctx.accounts.global_pool;
        
        global_pool.authority = ctx.accounts.authority.key();
        global_pool.reward_rate_bps = reward_rate_bps;
        global_pool.min_stake_amount = min_stake_amount;
        global_pool.total_pools = 0;
        global_pool.total_staked_value = 0;
        global_pool.total_rewards_distributed = 0;
        global_pool.current_epoch = 0;
        global_pool.is_paused = false;
        global_pool.bump = ctx.bumps.global_pool;

        msg!("🥦 Broccoli Global Pool initialized!");
        
        Ok(())
    }

    // ========================================================================
    // CREATE STAKING POOL
    // ========================================================================
    pub fn create_staking_pool(
        ctx: Context<CreateStakingPool>,
        pool_name: String,
    ) -> Result<()> {
        require!(pool_name.len() <= 32, BroccoliError::NameTooLong);
        
        let staking_pool = &mut ctx.accounts.staking_pool;
        let global_pool = &mut ctx.accounts.global_pool;
        
        staking_pool.token_mint = ctx.accounts.token_mint.key();
        staking_pool.pool_vault = ctx.accounts.pool_vault.key();
        staking_pool.authority = ctx.accounts.authority.key();
        staking_pool.total_staked = 0;
        staking_pool.total_stakers = 0;
        staking_pool.rewards_per_token = 0;
        staking_pool.last_update_time = Clock::get()?.unix_timestamp;
        staking_pool.is_active = true;
        staking_pool.bump = ctx.bumps.staking_pool;
        staking_pool.vault_bump = ctx.bumps.pool_vault;
        
        let name_bytes = pool_name.as_bytes();
        let mut name_array = [0u8; 32];
        let len = name_bytes.len().min(32);
        name_array[..len].copy_from_slice(&name_bytes[..len]);
        staking_pool.name = name_array;
        
        global_pool.total_pools += 1;
        
        msg!("🌱 New staking pool created: {}", pool_name);
        
        Ok(())
    }

    // ========================================================================
    // STAKE TOKENS
    // ========================================================================
    pub fn stake_tokens(ctx: Context<StakeTokens>, amount: u64) -> Result<()> {
        let global_pool = &ctx.accounts.global_pool;
        let staking_pool = &mut ctx.accounts.staking_pool;
        let user_stake = &mut ctx.accounts.user_stake;
        
        require!(!global_pool.is_paused, BroccoliError::PoolPaused);
        require!(staking_pool.is_active, BroccoliError::PoolInactive);
        require!(amount >= global_pool.min_stake_amount, BroccoliError::AmountTooSmall);
        
        // Update pending rewards before stake change
        if user_stake.staked_amount > 0 {
            let pending = calculate_pending_rewards(staking_pool, user_stake);
            user_stake.pending_rewards = user_stake.pending_rewards.checked_add(pending).unwrap();
        }
        user_stake.rewards_per_token_paid = staking_pool.rewards_per_token;
        
        // Transfer tokens from user to pool vault
        let decimals = ctx.accounts.token_mint.decimals;
        let cpi_accounts = TransferChecked {
            from: ctx.accounts.user_token_account.to_account_info(),
            mint: ctx.accounts.token_mint.to_account_info(),
            to: ctx.accounts.pool_vault.to_account_info(),
            authority: ctx.accounts.user.to_account_info(),
        };
        let cpi_program = ctx.accounts.token_program.to_account_info();
        let cpi_ctx = CpiContext::new(cpi_program, cpi_accounts);
        transfer_checked(cpi_ctx, amount, decimals)?;
        
        // Initialize new staker
        if user_stake.staked_amount == 0 {
            user_stake.user = ctx.accounts.user.key();
            user_stake.staking_pool = staking_pool.key();
            user_stake.stake_time = Clock::get()?.unix_timestamp;
            user_stake.bump = ctx.bumps.user_stake;
            staking_pool.total_stakers = staking_pool.total_stakers.checked_add(1).unwrap();
        }
        
        user_stake.staked_amount = user_stake.staked_amount.checked_add(amount).unwrap();
        user_stake.last_claim_time = Clock::get()?.unix_timestamp;
        staking_pool.total_staked = staking_pool.total_staked.checked_add(amount).unwrap();
        
        msg!("🌿 Staked {} tokens", amount);
        
        emit!(StakeEvent {
            user: ctx.accounts.user.key(),
            pool: staking_pool.key(),
            amount,
            timestamp: Clock::get()?.unix_timestamp,
        });
        
        Ok(())
    }

    // ========================================================================
    // UNSTAKE TOKENS
    // ========================================================================
    pub fn unstake_tokens(ctx: Context<UnstakeTokens>, amount: u64) -> Result<()> {
        let staking_pool = &mut ctx.accounts.staking_pool;
        let user_stake = &mut ctx.accounts.user_stake;
        
        require!(amount > 0, BroccoliError::AmountTooSmall);
        require!(user_stake.staked_amount >= amount, BroccoliError::InsufficientStake);
        
        // Update pending rewards
        let pending = calculate_pending_rewards(staking_pool, user_stake);
        user_stake.pending_rewards = user_stake.pending_rewards.checked_add(pending).unwrap();
        user_stake.rewards_per_token_paid = staking_pool.rewards_per_token;
        
        // Transfer tokens back to user
        let mint_key = staking_pool.token_mint;
        let seeds = &[
            b"staking_pool".as_ref(),
            mint_key.as_ref(),
            &[staking_pool.bump],
        ];
        let signer_seeds = &[&seeds[..]];
        
        let decimals = ctx.accounts.token_mint.decimals;
        let cpi_accounts = TransferChecked {
            from: ctx.accounts.pool_vault.to_account_info(),
            mint: ctx.accounts.token_mint.to_account_info(),
            to: ctx.accounts.user_token_account.to_account_info(),
            authority: staking_pool.to_account_info(),
        };
        let cpi_program = ctx.accounts.token_program.to_account_info();
        let cpi_ctx = CpiContext::new_with_signer(cpi_program, cpi_accounts, signer_seeds);
        transfer_checked(cpi_ctx, amount, decimals)?;
        
        // Update state
        user_stake.staked_amount = user_stake.staked_amount.checked_sub(amount).unwrap();
        staking_pool.total_staked = staking_pool.total_staked.checked_sub(amount).unwrap();
        
        if user_stake.staked_amount == 0 {
            staking_pool.total_stakers = staking_pool.total_stakers.checked_sub(1).unwrap();
        }
        
        msg!("🥦 Unstaked {} tokens", amount);
        
        emit!(UnstakeEvent {
            user: ctx.accounts.user.key(),
            pool: staking_pool.key(),
            amount,
            timestamp: Clock::get()?.unix_timestamp,
        });
        
        Ok(())
    }

    // ========================================================================
    // CLAIM REWARDS
    // ========================================================================
    pub fn claim_rewards(ctx: Context<ClaimRewards>) -> Result<()> {
        let staking_pool = &ctx.accounts.staking_pool;
        let user_stake = &mut ctx.accounts.user_stake;
        
        // Calculate total pending
        let pending = calculate_pending_rewards(staking_pool, user_stake);
        let total_rewards = user_stake.pending_rewards.checked_add(pending).unwrap();
        
        require!(total_rewards > 0, BroccoliError::NoRewardsToClaim);
        
        // Get available balance in reward vault
        let reward_vault_balance = ctx.accounts.reward_vault.lamports();
        let transfer_amount = total_rewards.min(reward_vault_balance);
        
        require!(transfer_amount > 0, BroccoliError::NoRewardsToClaim);
        
        // Transfer SOL from reward vault (PDA) to user using invoke_signed
        let token_mint = staking_pool.token_mint;
        let reward_vault_seeds = &[
            b"reward_vault".as_ref(),
            token_mint.as_ref(),
            &[ctx.bumps.reward_vault],
        ];
        let signer_seeds = &[&reward_vault_seeds[..]];
        
        // Use system_program::transfer with signer seeds
        anchor_lang::system_program::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.system_program.to_account_info(),
                anchor_lang::system_program::Transfer {
                    from: ctx.accounts.reward_vault.to_account_info(),
                    to: ctx.accounts.user.to_account_info(),
                },
                signer_seeds,
            ),
            transfer_amount,
        )?;
        
        // Update state
        user_stake.pending_rewards = 0;
        user_stake.rewards_per_token_paid = staking_pool.rewards_per_token;
        user_stake.total_claimed = user_stake.total_claimed.checked_add(transfer_amount).unwrap();
        user_stake.last_claim_time = Clock::get()?.unix_timestamp;
        
        msg!("🎉 Claimed {} lamports", transfer_amount);
        
        emit!(ClaimEvent {
            user: ctx.accounts.user.key(),
            pool: staking_pool.key(),
            amount: transfer_amount,
            timestamp: Clock::get()?.unix_timestamp,
        });
        
        Ok(())
    }

    // ========================================================================
    // DISTRIBUTE REWARDS (Admin)
    // ========================================================================
    pub fn distribute_rewards(ctx: Context<DistributeRewards>, amount: u64) -> Result<()> {
        let staking_pool = &mut ctx.accounts.staking_pool;
        let global_pool = &mut ctx.accounts.global_pool;
        
        require!(amount > 0, BroccoliError::AmountTooSmall);
        require!(staking_pool.total_staked > 0, BroccoliError::NoStakers);
        
        // Transfer SOL from admin to reward vault
        let cpi_context = CpiContext::new(
            ctx.accounts.system_program.to_account_info(),
            system_program::Transfer {
                from: ctx.accounts.authority.to_account_info(),
                to: ctx.accounts.reward_vault.to_account_info(),
            },
        );
        system_program::transfer(cpi_context, amount)?;
        
        // Update rewards per token (scaled by 1e18)
        let rewards_delta = (amount as u128)
            .checked_mul(1_000_000_000_000_000_000)
            .unwrap()
            .checked_div(staking_pool.total_staked as u128)
            .unwrap();
        
        staking_pool.rewards_per_token = staking_pool.rewards_per_token.checked_add(rewards_delta).unwrap();
        staking_pool.last_update_time = Clock::get()?.unix_timestamp;
        
        global_pool.total_rewards_distributed = global_pool.total_rewards_distributed.checked_add(amount).unwrap();
        global_pool.current_epoch = global_pool.current_epoch.checked_add(1).unwrap();
        
        msg!("💰 Distributed {} lamports to stakers", amount);
        
        emit!(DistributeEvent {
            pool: staking_pool.key(),
            amount,
            epoch: global_pool.current_epoch,
            timestamp: Clock::get()?.unix_timestamp,
        });
        
        Ok(())
    }

    // ========================================================================
    // PAUSE/UNPAUSE (Admin)
    // ========================================================================
    pub fn set_paused(ctx: Context<AdminAction>, paused: bool) -> Result<()> {
        ctx.accounts.global_pool.is_paused = paused;
        msg!("Pool paused: {}", paused);
        Ok(())
    }
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

fn calculate_pending_rewards(pool: &StakingPool, stake: &UserStake) -> u64 {
    if stake.staked_amount == 0 {
        return 0;
    }
    
    let diff = pool.rewards_per_token.checked_sub(stake.rewards_per_token_paid).unwrap_or(0);
    
    (stake.staked_amount as u128)
        .checked_mul(diff)
        .unwrap_or(0)
        .checked_div(1_000_000_000_000_000_000)
        .unwrap_or(0) as u64
}

// ============================================================================
// ACCOUNT STRUCTURES
// ============================================================================

#[account]
#[derive(Default)]
pub struct GlobalPool {
    pub authority: Pubkey,
    pub reward_rate_bps: u16,
    pub min_stake_amount: u64,
    pub total_pools: u32,
    pub total_staked_value: u64,
    pub total_rewards_distributed: u64,
    pub current_epoch: u64,
    pub is_paused: bool,
    pub bump: u8,
}

#[account]
#[derive(Default)]
pub struct StakingPool {
    pub token_mint: Pubkey,
    pub pool_vault: Pubkey,
    pub authority: Pubkey,
    pub name: [u8; 32],
    pub total_staked: u64,
    pub total_stakers: u32,
    pub rewards_per_token: u128,
    pub last_update_time: i64,
    pub is_active: bool,
    pub bump: u8,
    pub vault_bump: u8,
}

#[account]
#[derive(Default)]
pub struct UserStake {
    pub user: Pubkey,
    pub staking_pool: Pubkey,
    pub staked_amount: u64,
    pub pending_rewards: u64,
    pub rewards_per_token_paid: u128,
    pub stake_time: i64,
    pub last_claim_time: i64,
    pub total_claimed: u64,
    pub bump: u8,
}

// ============================================================================
// INSTRUCTION CONTEXTS
// ============================================================================

#[derive(Accounts)]
pub struct InitializeGlobalPool<'info> {
    #[account(
        init,
        payer = authority,
        space = 8 + 32 + 2 + 8 + 4 + 8 + 8 + 8 + 1 + 1 + 32,
        seeds = [b"global_pool"],
        bump
    )]
    pub global_pool: Account<'info, GlobalPool>,
    
    #[account(mut)]
    pub authority: Signer<'info>,
    
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CreateStakingPool<'info> {
    #[account(
        mut,
        seeds = [b"global_pool"],
        bump = global_pool.bump,
        has_one = authority
    )]
    pub global_pool: Account<'info, GlobalPool>,
    
    #[account(
        init,
        payer = authority,
        space = 8 + 32 + 32 + 32 + 32 + 8 + 4 + 16 + 8 + 1 + 1 + 1 + 32,
        seeds = [b"staking_pool", token_mint.key().as_ref()],
        bump
    )]
    pub staking_pool: Account<'info, StakingPool>,
    
    pub token_mint: InterfaceAccount<'info, Mint>,
    
    #[account(
        init,
        payer = authority,
        seeds = [b"pool_vault", token_mint.key().as_ref()],
        bump,
        token::mint = token_mint,
        token::authority = staking_pool,
    )]
    pub pool_vault: InterfaceAccount<'info, TokenAccount>,
    
    /// CHECK: PDA for SOL rewards
    #[account(
        mut,
        seeds = [b"reward_vault", token_mint.key().as_ref()],
        bump
    )]
    pub reward_vault: AccountInfo<'info>,
    
    #[account(mut)]
    pub authority: Signer<'info>,
    
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(amount: u64)]
pub struct StakeTokens<'info> {
    #[account(
        seeds = [b"global_pool"],
        bump = global_pool.bump
    )]
    pub global_pool: Account<'info, GlobalPool>,
    
    #[account(
        mut,
        seeds = [b"staking_pool", staking_pool.token_mint.as_ref()],
        bump = staking_pool.bump
    )]
    pub staking_pool: Account<'info, StakingPool>,
    
    #[account(
        init_if_needed,
        payer = user,
        space = 8 + 32 + 32 + 8 + 8 + 16 + 8 + 8 + 8 + 1 + 32,
        seeds = [b"user_stake", staking_pool.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub user_stake: Account<'info, UserStake>,
    
    pub token_mint: InterfaceAccount<'info, Mint>,
    
    #[account(
        mut,
        seeds = [b"pool_vault", staking_pool.token_mint.as_ref()],
        bump = staking_pool.vault_bump,
    )]
    pub pool_vault: InterfaceAccount<'info, TokenAccount>,
    
    #[account(
        mut,
        constraint = user_token_account.owner == user.key(),
        constraint = user_token_account.mint == staking_pool.token_mint
    )]
    pub user_token_account: InterfaceAccount<'info, TokenAccount>,
    
    #[account(mut)]
    pub user: Signer<'info>,
    
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UnstakeTokens<'info> {
    #[account(
        mut,
        seeds = [b"staking_pool", staking_pool.token_mint.as_ref()],
        bump = staking_pool.bump
    )]
    pub staking_pool: Account<'info, StakingPool>,
    
    #[account(
        mut,
        seeds = [b"user_stake", staking_pool.key().as_ref(), user.key().as_ref()],
        bump = user_stake.bump,
        has_one = user
    )]
    pub user_stake: Account<'info, UserStake>,
    
    pub token_mint: InterfaceAccount<'info, Mint>,
    
    #[account(
        mut,
        seeds = [b"pool_vault", staking_pool.token_mint.as_ref()],
        bump = staking_pool.vault_bump,
    )]
    pub pool_vault: InterfaceAccount<'info, TokenAccount>,
    
    #[account(
        mut,
        constraint = user_token_account.owner == user.key(),
        constraint = user_token_account.mint == staking_pool.token_mint
    )]
    pub user_token_account: InterfaceAccount<'info, TokenAccount>,
    
    #[account(mut)]
    pub user: Signer<'info>,
    
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct ClaimRewards<'info> {
    #[account(
        seeds = [b"staking_pool", staking_pool.token_mint.as_ref()],
        bump = staking_pool.bump
    )]
    pub staking_pool: Account<'info, StakingPool>,
    
    #[account(
        mut,
        seeds = [b"user_stake", staking_pool.key().as_ref(), user.key().as_ref()],
        bump = user_stake.bump,
        has_one = user
    )]
    pub user_stake: Account<'info, UserStake>,
    
    /// CHECK: PDA for SOL rewards
    #[account(
        mut,
        seeds = [b"reward_vault", staking_pool.token_mint.as_ref()],
        bump
    )]
    pub reward_vault: AccountInfo<'info>,
    
    #[account(mut)]
    pub user: Signer<'info>,
    
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct DistributeRewards<'info> {
    #[account(
        mut,
        seeds = [b"global_pool"],
        bump = global_pool.bump,
        has_one = authority
    )]
    pub global_pool: Account<'info, GlobalPool>,
    
    #[account(
        mut,
        seeds = [b"staking_pool", staking_pool.token_mint.as_ref()],
        bump = staking_pool.bump
    )]
    pub staking_pool: Account<'info, StakingPool>,
    
    /// CHECK: PDA for SOL rewards
    #[account(
        mut,
        seeds = [b"reward_vault", staking_pool.token_mint.as_ref()],
        bump
    )]
    pub reward_vault: AccountInfo<'info>,
    
    #[account(mut)]
    pub authority: Signer<'info>,
    
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminAction<'info> {
    #[account(
        mut,
        seeds = [b"global_pool"],
        bump = global_pool.bump,
        has_one = authority
    )]
    pub global_pool: Account<'info, GlobalPool>,
    
    pub authority: Signer<'info>,
}

// ============================================================================
// EVENTS
// ============================================================================

#[event]
pub struct StakeEvent {
    pub user: Pubkey,
    pub pool: Pubkey,
    pub amount: u64,
    pub timestamp: i64,
}

#[event]
pub struct UnstakeEvent {
    pub user: Pubkey,
    pub pool: Pubkey,
    pub amount: u64,
    pub timestamp: i64,
}

#[event]
pub struct ClaimEvent {
    pub user: Pubkey,
    pub pool: Pubkey,
    pub amount: u64,
    pub timestamp: i64,
}

#[event]
pub struct DistributeEvent {
    pub pool: Pubkey,
    pub amount: u64,
    pub epoch: u64,
    pub timestamp: i64,
}

// ============================================================================
// ERRORS
// ============================================================================

#[error_code]
pub enum BroccoliError {
    #[msg("Pool is currently paused")]
    PoolPaused,
    
    #[msg("Pool is not active")]
    PoolInactive,
    
    #[msg("Amount is too small")]
    AmountTooSmall,
    
    #[msg("Insufficient staked balance")]
    InsufficientStake,
    
    #[msg("No rewards available to claim")]
    NoRewardsToClaim,
    
    #[msg("No stakers in pool")]
    NoStakers,
    
    #[msg("Pool name too long (max 32 characters)")]
    NameTooLong,
    
    #[msg("Unauthorized action")]
    Unauthorized,
}
