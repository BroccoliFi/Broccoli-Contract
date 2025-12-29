import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import { PublicKey, Keypair, SystemProgram, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

// BROCCOLI Token on mainnet (pump.fun)
const BROCCOLI_MINT = new PublicKey("DsDbmVft8gAoN2k8ztkVZCBTjpRzr5A9GtCvPCXNpump");

async function main() {
  console.log("🥦 Initializing Broccoli Staking on MAINNET...\n");

  // Load wallet
  const walletPath = path.join(os.homedir(), ".config", "solana", "id.json");
  const walletKeypair = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(walletPath, "utf-8")))
  );
  console.log("Wallet:", walletKeypair.publicKey.toBase58());

  // Setup provider for mainnet
  const connection = new anchor.web3.Connection(
    "https://api.mainnet-beta.solana.com",
    "confirmed"
  );
  
  const wallet = new anchor.Wallet(walletKeypair);
  const provider = new anchor.AnchorProvider(connection, wallet, {
    preflightCommitment: "confirmed",
  });
  anchor.setProvider(provider);

  // Load program
  const programId = new PublicKey("7WgAsZ8AyqSRMeS2ZUq6qv1xbtGtgznLQesZJPHKeVaQ");
  const idl = JSON.parse(
    fs.readFileSync("./target/idl/broccoli_contract.json", "utf-8")
  );
  const program = new Program(idl, provider);

  // Check balance
  const balance = await connection.getBalance(walletKeypair.publicKey);
  console.log("Balance:", balance / LAMPORTS_PER_SOL, "SOL\n");

  // Derive PDAs
  const [globalPoolPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global_pool")],
    programId
  );
  console.log("Global Pool PDA:", globalPoolPda.toBase58());

  const [stakingPoolPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("staking_pool"), BROCCOLI_MINT.toBuffer()],
    programId
  );
  console.log("Staking Pool PDA:", stakingPoolPda.toBase58());

  const [poolVaultPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("pool_vault"), BROCCOLI_MINT.toBuffer()],
    programId
  );
  console.log("Pool Vault PDA:", poolVaultPda.toBase58());

  const [rewardVaultPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("reward_vault"), BROCCOLI_MINT.toBuffer()],
    programId
  );
  console.log("Reward Vault PDA:", rewardVaultPda.toBase58());
  console.log("");

  // Step 1: Initialize Global Pool
  console.log("Step 1: Initializing Global Pool...");
  try {
    const globalPoolAccount = await connection.getAccountInfo(globalPoolPda);
    if (globalPoolAccount) {
      console.log("✓ Global Pool already exists\n");
    } else {
      const tx = await (program.methods as any)
        .initializeGlobalPool(
          1000, // 10% reward rate (in basis points)
          new BN(1) // 1 token minimum stake
        )
        .accounts({
          globalPool: globalPoolPda,
          authority: walletKeypair.publicKey,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      console.log("✓ Global Pool initialized! TX:", tx, "\n");
    }
  } catch (e: any) {
    if (e.message?.includes("already in use")) {
      console.log("✓ Global Pool already exists\n");
    } else {
      console.error("Error initializing global pool:", e.message);
      throw e;
    }
  }

  // Step 2: Create Staking Pool for BROCCOLI
  console.log("Step 2: Creating BROCCOLI Staking Pool...");
  try {
    const stakingPoolAccount = await connection.getAccountInfo(stakingPoolPda);
    if (stakingPoolAccount) {
      console.log("✓ Staking Pool already exists\n");
    } else {
      const tx = await (program.methods as any)
        .createStakingPool("BROCCOLI Staking Pool")
        .accounts({
          stakingPool: stakingPoolPda,
          globalPool: globalPoolPda,
          tokenMint: BROCCOLI_MINT,
          poolVault: poolVaultPda,
          rewardVault: rewardVaultPda,
          authority: walletKeypair.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      console.log("✓ Staking Pool created! TX:", tx, "\n");
    }
  } catch (e: any) {
    if (e.message?.includes("already in use")) {
      console.log("✓ Staking Pool already exists\n");
    } else {
      console.error("Error creating staking pool:", e.message);
      throw e;
    }
  }

  // Step 3: Initialize Reward Vault (SOL vault for rewards)
  console.log("Step 3: Checking Reward Vault...");
  try {
    const rewardVaultAccount = await connection.getAccountInfo(rewardVaultPda);
    if (rewardVaultAccount) {
      console.log("✓ Reward Vault exists, balance:", rewardVaultAccount.lamports / LAMPORTS_PER_SOL, "SOL\n");
    } else {
      console.log("ℹ Reward Vault will be created on first distribution\n");
    }
  } catch (e) {
    console.log("ℹ Reward Vault not yet created\n");
  }

  console.log("═══════════════════════════════════════════════════════════");
  console.log("🎉 MAINNET DEPLOYMENT COMPLETE!");
  console.log("═══════════════════════════════════════════════════════════");
  console.log("");
  console.log("Program ID:", programId.toBase58());
  console.log("BROCCOLI Token:", BROCCOLI_MINT.toBase58());
  console.log("Global Pool:", globalPoolPda.toBase58());
  console.log("Staking Pool:", stakingPoolPda.toBase58());
  console.log("Pool Vault:", poolVaultPda.toBase58());
  console.log("Reward Vault:", rewardVaultPda.toBase58());
  console.log("");
  console.log("Next steps:");
  console.log("1. Update frontend .env.local with NEXT_PUBLIC_SOLANA_NETWORK=mainnet-beta");
  console.log("2. Start the fee collector to distribute rewards");
  console.log("3. Users can now stake BROCCOLI tokens!");
  console.log("");
}

main().catch(console.error);

