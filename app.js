const TOKEN_MINT = "BcHEaaTCvycPwwsJ9yQTXdHP9X2gCLkznDbZ8VySpump";
const RPC_ENDPOINT = "https://solana-rpc.publicnode.com";
const CONFIRM_TIMEOUT_MS = 90_000;
const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";

let sdkPromise;

const statusEl = document.getElementById("status");
const txLink = document.getElementById("tx-link");
const handleInput = document.getElementById("x-handle");
const buttons = [...document.querySelectorAll("[data-burn-amount]")];

buttons.forEach((button) => {
  button.addEventListener("click", () => burnJotchua(button.dataset.burnAmount, button));
});

async function burnJotchua(amountUi, clickedButton) {
  setBusy(true, clickedButton);
  txLink.hidden = true;
  setStatus("Opening wallet...");

  try {
    const provider = getWalletProvider();
    const [{ Connection, PublicKey, Transaction, TransactionInstruction }, splToken] = await loadSdk();
    const wallet = await provider.connect();
    const owner = wallet.publicKey ?? provider.publicKey;
    if (!owner) throw new Error("Wallet not connected.");

    const connection = new Connection(RPC_ENDPOINT, "confirmed");
    const mint = new PublicKey(TOKEN_MINT);
    const { decimals, tokenProgramId } = await getMintInfo(connection, mint, PublicKey);
    const amount = toBaseUnits(amountUi, decimals);
    const tokenAccount = await splToken.getAssociatedTokenAddress(mint, owner, false, tokenProgramId);
    const balance = await connection.getTokenAccountBalance(tokenAccount).catch(() => null);
    if (!balance) throw new Error("This wallet has no Jotchua token account.");
    if (BigInt(balance.value.amount) < amount) throw new Error("Not enough Jotchua in this wallet.");

    setStatus(`Burning ${amountUi} $Jotchua...`);
    const transaction = new Transaction();
    const memoText = buildMemo(amountUi);
    if (memoText) {
      transaction.add(
        new TransactionInstruction({
          keys: [],
          programId: new PublicKey(MEMO_PROGRAM_ID),
          data: new TextEncoder().encode(memoText)
        })
      );
    }
    transaction.add(splToken.createBurnInstruction(tokenAccount, mint, owner, amount, [], tokenProgramId));
    const latestBlockhash = await connection.getLatestBlockhash("confirmed");
    transaction.feePayer = owner;
    transaction.recentBlockhash = latestBlockhash.blockhash;

    const signature = await sendTransaction(provider, connection, transaction);
    setStatus("Confirming burn...");
    await waitForConfirmation(connection, signature, latestBlockhash);

    setStatus(`Nice. Burned ${amountUi} $Jotchua.`);
    txLink.href = `https://solscan.io/tx/${signature}`;
    txLink.hidden = false;
  } catch (error) {
    setStatus(cleanError(error));
  } finally {
    setBusy(false);
  }
}

async function loadSdk() {
  sdkPromise ??= Promise.all([
    import("https://esm.sh/@solana/web3.js@1.98.2"),
    import("https://esm.sh/@solana/spl-token@0.4.13")
  ]);
  return sdkPromise;
}

function getWalletProvider() {
  const provider = window.solana;
  if (!provider) throw new Error("Install Phantom, Backpack, or a Solana wallet.");
  if (!provider.isConnected && typeof provider.connect !== "function") throw new Error("Wallet provider unavailable.");
  return provider;
}

async function getMintInfo(connection, mint, PublicKey) {
  const account = await connection.getParsedAccountInfo(mint, "confirmed");
  if (!account.value) throw new Error("Jotchua mint not found.");
  return {
    decimals: account.value.data?.parsed?.info?.decimals ?? 6,
    tokenProgramId: new PublicKey(account.value.owner)
  };
}

async function sendTransaction(provider, connection, transaction) {
  if (typeof provider.signAndSendTransaction === "function") {
    const result = await provider.signAndSendTransaction(transaction);
    return result.signature;
  }

  if (typeof provider.signTransaction !== "function") throw new Error("Wallet cannot sign transactions.");
  const signed = await provider.signTransaction(transaction);
  return connection.sendRawTransaction(signed.serialize(), { skipPreflight: false });
}

async function waitForConfirmation(connection, signature, latestBlockhash) {
  try {
    await connection.confirmTransaction({ signature, ...latestBlockhash }, "confirmed");
    return;
  } catch (error) {
    const status = await getSignatureStatus(connection, signature);
    if (isConfirmed(status)) return;
    if (status?.err) throw new Error(`Transaction failed: ${JSON.stringify(status.err)}`);
    if (!String(error?.message || error).toLowerCase().includes("expired")) throw error;
  }

  const startedAt = Date.now();
  while (Date.now() - startedAt < CONFIRM_TIMEOUT_MS) {
    await sleep(2_000);
    const status = await getSignatureStatus(connection, signature);
    if (isConfirmed(status)) return;
    if (status?.err) throw new Error(`Transaction failed: ${JSON.stringify(status.err)}`);
  }

  throw new Error("Burn sent, but confirmation is still pending. Check the explorer link in your wallet.");
}

async function getSignatureStatus(connection, signature) {
  const response = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
  return response.value?.[0] ?? null;
}

function isConfirmed(status) {
  return status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized";
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toBaseUnits(amountUi, decimals) {
  const [whole, fraction = ""] = String(amountUi).split(".");
  const padded = `${fraction}${"0".repeat(decimals)}`.slice(0, decimals);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(padded || "0");
}

function buildMemo(amountUi) {
  const handle = normalizeHandle(handleInput?.value ?? "");
  if (!handle) return "";
  return `jotchua-burn:v1 handle=${handle} amount=${amountUi}`;
}

function normalizeHandle(value) {
  const handle = value.trim().replace(/^@+/, "");
  if (!handle) return "";
  if (!/^[A-Za-z0-9_]{5,15}$/.test(handle)) throw new Error("Invalid X handle. Use 5-15 letters, numbers, or underscores.");
  return `@${handle}`;
}

function setBusy(isBusy, clickedButton) {
  buttons.forEach((button) => {
    button.disabled = isBusy;
    button.classList.toggle("loading", isBusy && button === clickedButton);
  });
}

function setStatus(message) {
  statusEl.textContent = message;
}

function cleanError(error) {
  const message = error?.message || String(error);
  if (message.includes("User rejected")) return "Cancelled.";
  return message.replace(/^failed to send transaction:\s*/i, "");
}
