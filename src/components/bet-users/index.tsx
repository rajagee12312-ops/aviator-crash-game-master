import React from "react";
// import { useCrashContext } from "../Main/context";
import { FiChevronLeft, FiChevronRight } from "react-icons/fi";
import AllData from "./all-data";
import MyBets from "./my-bets";
import TopHistory from "./top-history";
import Context from "../../context";
import { BettedUserType } from "../../utils/interfaces";
import { formatPKR } from "../../utils/currency";

export default function BetsUsers() {
  const {
    previousHand,
    bettedUsers,
    simulatedBets,
    previousSimulatedBets,
    onlinePlayerCount,
    getMyBets,
  } = React.useContext(Context);
  const [headerType, setHeaderType] = React.useState("all");
  const [allData, setAllData] = React.useState<BettedUserType[]>([]);
  const [pre, setPre] = React.useState(false);
  const [collapsed, setCollapsed] = React.useState(false);

  const header = [
    { type: "all", value: "All Bets" },
    { type: "my", value: "My Bets", onClick: "myBet" },
    { type: "cashouts", value: "Cashouts" },
    { type: "players", value: "Players" },
    { type: "history", value: "History" },
  ];

  const getData = (e) => {
    if (e === "myBet") getMyBets();
  };

  React.useEffect(() => {
    setAllData(pre ? previousHand : bettedUsers);
  }, [pre, bettedUsers, previousHand]);

  const totalBet = allData.reduce((total, bet) => total + Number(bet.betAmount || 0), 0);
  const playerCount = new Set(allData.map((bet) => bet.playerId || bet.name)).size;
  const simulatedRows = pre ? previousSimulatedBets : simulatedBets;
  const simulatedPlayerCount = new Set(
    simulatedRows.map((bet) => bet.playerId || bet.name)
  ).size;
  const visibleData = headerType === "cashouts"
    ? allData.filter((bet) => bet.cashouted)
    : allData;
  const visibleSimulatedRows = headerType === "cashouts"
    ? simulatedRows.filter((bet) => bet.cashouted)
      : simulatedRows;
  const sectionTitle = header.find((item) => item.type === headerType)?.value || "All Bets";

  return (
    <div className={`info-board ${collapsed ? "collapsed" : ""}`}>
      <div className="bets-block">
        <div className="bets-sidebar-header">
          {!collapsed && <h2>{sectionTitle}</h2>}
          <button
            aria-label={collapsed ? "Expand bets sidebar" : "Collapse bets sidebar"}
            className="bets-collapse-button"
            onClick={() => setCollapsed((value) => !value)}
            type="button"
          >
            {collapsed ? <FiChevronRight aria-hidden="true" /> : <FiChevronLeft aria-hidden="true" />}
          </button>
        </div>
        {!collapsed && (
          <>
            <div className="bets-summary">
              <div><span>Total bet</span><strong>{formatPKR(totalBet)}</strong></div>
              <div><span>Real bettors</span><strong>{playerCount}</strong></div>
              <div aria-label={`${onlinePlayerCount} real players online`}>
                <span>Online now</span>
                <strong>{onlinePlayerCount}</strong>
              </div>
              <div className="simulated-activity-summary" role="note">
                <span>Simulated players</span>
                <strong>{simulatedPlayerCount}</strong>
                <small>Demo wagers only; excluded from online count and totals.</small>
              </div>
              <button
                className={`previous-hand-button ${pre ? "selected" : ""}`}
                onClick={() => setPre((value) => !value)}
                type="button"
              >
                {pre ? "Previous hand" : "Current round"}
              </button>
            </div>
            <div className="bet-block-nav">
            <div className="navigation-switcher">
              {header.map((item, index) => (
                <button
                  key={item.type}
                  className={`tab ${headerType === item.type ? "click" : ""}`}
                  onClick={() => {
                    setHeaderType(item.type);
                    item.onClick && getData(item.onClick);
                  }}
                  type="button"
                >
                  {item.value}
                </button>
              ))}
            </div>
          </div>
            <div className="data-list">
              {headerType === "all" || headerType === "cashouts" || headerType === "players" ? (
                <AllData
                  allData={visibleData}
                  simulatedRows={visibleSimulatedRows}
                  emptyMessage={headerType === "cashouts"
                    ? "No cashouts yet."
                    : headerType === "players"
                      ? "No player activity yet."
                      : "No connected-player wagers yet."}
                />
              ) : headerType === "my" ? (
                <MyBets />
              ) : (
                <TopHistory />
              )}
            </div>
          </>
        )}
        {/* <div className="bets-footer">
          <div className="provably-fair-block">
            <span>This game is </span>
            <div className="provably-fair">
              <div className="i-fair"></div>
              <span className="text-provably-fair">Provably Fair</span>
            </div>
          </div>
          <div className="logo-block">
            <span>Powered by</span>
            <a target="_blank" href="https://spribe.co" rel="noreferrer">
              <div className="i-logo"></div>
            </a>
          </div>
        </div> */}
      </div>
    </div>
  );
}
