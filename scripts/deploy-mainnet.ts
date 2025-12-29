/**
 * MAINNET DEPLOYMENT SCRIPT
 * 
 * This script will:
 * 1. Deploy/upgrade the Broccoli staking program to mainnet
 * 2. Initialize the global pool (if not already initialized)
 * 3. Create a staking pool for the BROCCOLI token
 * 
 * REQUIREMENTS:
 * - Sufficient SOL in wallet (recommended: 3-5 SOL)
 * - Solana CLI configured for mainnet
 * 
 * RUN WITH CAUTION - THIS IS MAINNET!
 */

import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { PublicKey, LAMPORTS_PER_SOL, Connection } from "@solana/web3.js";
import { BroccoliContract } from "../target/types/broccoli_contract";

// BROCCOLI Token Mint (pump.fun)
const BROCCOLI_TOKEN_MINT = new PublicKey("DsDbmVft8gAoN2k8ztkVZCBTjpRzr5A9GtCvPCXNpump");

async function main() {
  console.log("🥦 BROCCOLI MAINNET DEPLOYMENT");
  console.log("================================\n");
  
  // Setup provider
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  
  const connection = provider.connection;
  const wallet = provider.wallet;
  
  // Verify we're on mainnet
  const genesisHash = await connection.getGenesisHash();
  const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
  
  if (genesisHash !== MAINNET_GENESIS) {
    console.error("❌ ERROR: Not connected to mainnet!");
    console.log("Genesis hash:", genesisHash);
    console.log("Expected:", MAINNET_GENESIS);
    console.log("\nMake sure Anchor.toml has cluster = \"mainnet\" and run:");
    console.log("  solana config set --url mainnet-beta");
    process.exit(1);
  }
  
  console.log("✅ Connected to Solana MAINNET");
  console.log("Wallet:", wallet.publicKey.toBase58());
  
  // Check wallet balance
  const balance = await connection.getBalance(wallet.publicKey);
  console.log("Balance:", balance / LAMPORTS_PER_SOL, "SOL");
  
  if (balance < 2 * LAMPORTS_PER_SOL) {
    console.error("❌ ERROR: Insufficient balance. Need at least 2 SOL for deployment.");
    process.exit(1);
  }
  
  console.log("\n⚠️  WARNING: This will deploy to MAINNET!");
  console.log("Press Ctrl+C within 10 seconds to cancel...\n");
  await sleep(10000);
  
  const program = anchor.workspace.BroccoliContract as Program<BroccoliContract>;
  console.log("Program ID:", program.programId.toBase58());
  
  // Derive PDAs
  const [globalPool] = PublicKey.findProgramAddressSync(
    [Buffer.from("global_pool")],
    program.programId
  );
  
  const [stakingPool] = PublicKey.findProgramAddressSync(
    [Buffer.from("staking_pool"), BROCCOLI_TOKEN_MINT.toBuffer()],
    program.programId
  );
  
  const [poolVault] = PublicKey.findProgramAddressSync(
    [Buffer.from("pool_vault"), BROCCOLI_TOKEN_MINT.toBuffer()],
    program.programId
  );
  
  const [rewardVault] = PublicKey.findProgramAddressSync(
    [Buffer.from("reward_vault"), BROCCOLI_TOKEN_MINT.toBuffer()],
    program.programId
  );
  
  console.log("\n📍 PDA Addresses:");
  console.log("Global Pool:", globalPool.toBase58());
  console.log("Staking Pool:", stakingPool.toBase58());
  console.log("Pool Vault:", poolVault.toBase58());
  console.log("Reward Vault:", rewardVault.toBase58());
  
  // Step 1: Check if Global Pool exists
  console.log("\n📦 Step 1: Checking Global Pool...");
  let globalPoolAccount = await connection.getAccountInfo(globalPool);
  
  if (!globalPoolAccount) {
    console.log("Initializing Global Pool...");
    
    const tx = await program.methods
      .initializeGlobalPool(
        100,  // 1% reward rate (basis points)
        1000000 // Minimum stake: 1 token (6 decimals)
      )
      .accounts({
        globalPool,
        authority: wallet.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();
    
    console.log("✅ Global Pool initialized!");
    console.log("Transaction:", tx);
    
    await sleep(2000); // Wait for confirmation
  } else {
    console.log("✅ Global Pool already exists");
  }
  
  // Step 2: Create Staking Pool for BROCCOLI token
  console.log("\n📦 Step 2: Creating BROCCOLI Staking Pool...");
  let stakingPoolAccount = await connection.getAccountInfo(stakingPool);
  
  if (!stakingPoolAccount) {
    console.log("Creating staking pool for BROCCOLI token...");
    console.log("Token Mint:", BROCCOLI_TOKEN_MINT.toBase58());
    
    // Get the token program (Token-2022 for pump.fun tokens)
    const tokenAccountInfo = await connection.getAccountInfo(BROCCOLI_TOKEN_MINT);
    if (!tokenAccountInfo) {
      console.error("❌ ERROR: Token mint not found!");
      process.exit(1);
    }
    
    const tokenProgramId = tokenAccountInfo.owner;
    console.log("Token Program:", tokenProgramId.toBase58());
    
    const tx = await program.methods
      .createStakingPool("BROCCOLI Staking")
      .accounts({
        globalPool,
        stakingPool,
        tokenMint: BROCCOLI_TOKEN_MINT,
        poolVault,
        rewardVault,
        authority: wallet.publicKey,
        tokenProgram: tokenProgramId,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();
    
    console.log("✅ BROCCOLI Staking Pool created!");
    console.log("Transaction:", tx);
  } else {
    console.log("✅ Staking Pool already exists");
  }
  
  // Print summary
  console.log("\n" + "=".repeat(60));
  console.log("🥦 MAINNET DEPLOYMENT COMPLETE!");
  console.log("=".repeat(60));
  console.log("\n📋 Configuration for frontend (.env.local):");
  console.log("─".repeat(60));
  console.log(`NEXT_PUBLIC_SOLANA_NETWORK=mainnet-beta`);
  console.log(`NEXT_PUBLIC_SOLANA_RPC_URL=https://api.mainnet-beta.solana.com`);
  console.log(`NEXT_PUBLIC_PROGRAM_ID=${program.programId.toBase58()}`);
  console.log(`NEXT_PUBLIC_BROCCOLI_TOKEN_MINT=${BROCCOLI_TOKEN_MINT.toBase58()}`);
  console.log("─".repeat(60));
  
  console.log("\n📋 Update config.ts with:");
  console.log("─".repeat(60));
  console.log(`stakingPool: new PublicKey("${stakingPool.toBase58()}"),`);
  console.log(`poolVault: new PublicKey("${poolVault.toBase58()}"),`);
  console.log(`rewardVault: new PublicKey("${rewardVault.toBase58()}"),`);
  console.log("─".repeat(60));
  
  console.log("\n✨ You can now start staking BROCCOLI tokens!");
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("❌ Deployment failed:", err);
    process.exit(1);
  });




