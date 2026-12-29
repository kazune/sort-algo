# ソートアルゴリズムの計測とトレース

C で実装した9種類のソートを、同じ入力で計測したり、操作を NDJSON として記録したりできます。
出力は、別のプログラムで集計または再生できます。

## ビルドと実行

C のソースは `src/c/`、ビューアーのソースは `src/viewer/` にあります。
ビルドには C11 対応の C コンパイラと `make` が必要で、計測には POSIX の単調時計を使います。
テストには Python 3 が必要です。

```sh
make
make test
./benchmark quick --size 10000 --seed 42 --repeat 10
./trace merge --size 8 --seed 42 > merge.ndjson
./trace hybrid --size 33 --seed 42 > hybrid.ndjson
./trace intro --size 512 --seed 532 > intro.ndjson
```

| アルゴリズム引数 | ソート方式 |
| --- | --- |
| `bubble` | バブルソート |
| `insertion` | 挿入ソート |
| `heap` | ヒープソート |
| `quick` | 中央の要素をピボットに選ぶ3分割クイックソート |
| `merge` | 区間を再帰的に二分する安定なマージソート |
| `merge-bottom-up` | 幅1から区間の幅を倍にしながら、隣接する区間を左から併合する安定なマージソート |
| `hybrid` | 32要素以下の部分区間を挿入ソートで整列する安定なマージソート |
| `hybrid-bottom-up` | 最大32要素ずつ挿入ソートし、幅32から倍にしながら隣接区間を併合する安定なマージソート |
| `intro` | 32要素以下では挿入ソートを使い、分割の深さが上限に達するとヒープソートに切り替える3分割クイックソート |

`intro` の分割の深さの上限は、入力が2要素以上の場合に `2 * floor(log2(n))` です。

最初にアルゴリズムを指定し、その後にオプションを指定します。
数値を指定する場合は10進数字のみを使います。

| オプション | 指定できる値 |
| --- | --- |
| `--size` | 必須。0以上で、上限は `SIZE_MAX / sizeof(int)`（`merge`・`merge-bottom-up`・`hybrid`・`hybrid-bottom-up` はその半分） |
| `--seed` | 必須。0〜4294967295 |
| `--set` | `rand`（疑似乱数、重複する場合あり）、`uniq`（0から `n-1` を各1回）、`equal`（すべて0）。既定値は `rand` |
| `--order` | `generated`（生成順）、`asc`（昇順）、`desc`（降順）。既定値は `generated` |
| `--repeat` | `benchmark` 専用。1〜`SIZE_MAX / sizeof(uint64_t)`。既定値は1 |

同じ要素数とシードから、どのアルゴリズムでも同じ初期配列を生成します。
`--set uniq --order generated` は、数値シードを使ってフィッシャー・イェーツ法で値をシャッフルします。
`--set uniq` の要素数は `INT_MAX + 1` と `UINT32_MAX` の小さい方も上限とします。
互換用の `--seed asc` と `--seed desc` は、数値シード `0` で生成した値をそれぞれ昇順と降順に並べ、`--set` や `--order` の併用はエラーになります。
この並べ替えは計測とトレースの開始前に行います。
未指定の必須オプション、重複・未知のオプション、範囲外の値、メモリ確保の失敗は、標準エラーに診断を出して非ゼロで終了します。

## 計測

`benchmark` はトレース無効でビルドします。
既定の最適化設定は `benchmark` と `profile` が `-O0`、`trace` と `trace-filter` が `-O2` です。
各試行では同じ初期配列を作業領域にコピーし、単調時計でソート関数の実行時間を測ります。
配列の生成・確保・コピー、整列結果の検証、NDJSON の出力は計測区間の外です。
`elapsed_ns` は全試行の中央値で、試行数が偶数なら中央2件の平均を整数ナノ秒に切り捨てます。

## イベントごとの区間計測

`profile` は `trace` と同じ操作列を数え、指定したイベント数ごとにソート開始からの累積時間をナノ秒で記録します。
`--every` は正の整数で、既定値は10,000です。
比較・交換・書き込みのほか、処理範囲とピボットもそれぞれ1イベントとして数えます。

```sh
./profile merge --size 10000 --seed 42 --set rand --every 10000
```

出力は `header`、0件以上の `checkpoint`、`result` の順です。
`checkpoint` の `event` は累積イベント件数、`elapsed_ns` はその時点の累積時間です。
`result` には全イベント件数 `events`、全所要時間 `elapsed_ns`、計測間隔 `every`、検証結果 `sorted` が入ります。
先に計測外でイベント数を数えて記録領域を確保し、計測後に JSONL を出力します。
区間計測にはイベントを数える処理と時計の読み取りが含まれるため、方式間の実行時間の比較には `benchmark` を使います。

## NDJSON

標準出力には1行につき1個の JSON オブジェクトを出力します。
`benchmark` の順序は `header`、`result` です。
`trace` の順序は `header`、`initial`、0件以上の操作イベント、`result` です。

両コマンドの `header` には `version`、`algorithm`、`n`、`seed`、`generator` があり、同じアルゴリズムと入力条件での計測結果とトレースを照合できます。
`--set` または `--order` を明示すると、ヘッダーに両方の設定値が入ります。
`header.seed` は、数値指定では整数、`asc` または `desc` を指定した場合はその文字列です。
`bubble` と `insertion` はバージョン1、`heap`・`quick`・`merge`・`merge-bottom-up`・`hybrid`・`hybrid-bottom-up`・`intro` はバージョン2です。
バージョン2には通し添字で参照できる全セル数 `slots` が入り、`merge`・`merge-bottom-up`・`hybrid`・`hybrid-bottom-up` では `2*n`、ほかの方式では `n` です。
`initial.array` には主配列の `n` 要素が入ります。

添字は0始まりで、範囲の上端は含みません。

| イベント | フィールドと意味 |
| --- | --- |
| `compare` | `i` と `j` が比較対象の添字、`left` と `right` がその時点の値。退避したキーやピボットを比較する場合は `j` が `null` |
| `swap` | 添字 `i` と `j` の値を交換 |
| `write` | 添字 `i` に `value` を代入。`merge`・`merge-bottom-up`・`hybrid`・`hybrid-bottom-up` の `from` はコピー元の通し添字。退避したキーを書き戻す場合は `null` |
| `range` | `[lo, hi)` が処理範囲。`heap` では有効なヒープ、`quick` では分割対象、`merge` と `merge-bottom-up` では併合対象、`hybrid` と `hybrid-bottom-up` では挿入ソートまたは併合の対象 |
| `pivot` | `quick` と `intro` のピボットの選択時点の添字 `i` と値 `value` |

`intro` の `range.phase` は、ピボットによる分割なら `partition`、挿入ソートなら `insertion`、ヒープソートなら `heap` です。
`heap` のフェーズでは、有効なヒープが縮むたびに範囲を出力します。

トレースを再生するには、初期配列に `swap` と `write` を記録順に適用します。
`merge`・`merge-bottom-up`・`hybrid`・`hybrid-bottom-up` の主配列は `[0, n)`、補助領域は `[n, 2*n)` です。
補助領域のセルは最初は未設定で、たとえば `n = 8` のとき添字 `2` の値を補助領域にコピーする操作は `{"type":"write","i":10,"value":42,"from":2}` と表せます。
併合では、補助領域上の値を比較し、主配列へ書き戻します。

正常終了時の `result` には `sorted: true` が入ります。
`benchmark` は `elapsed_ns` と `repeat` を、`trace` は `comparisons`、`swaps`、`writes` を出力します。
`trace` は操作イベントをソート中に逐次出力し、整列結果の検証に成功したら末尾に `result` を出力します。
途中で失敗すると標準出力に未完了のトレースが残る場合があります。
読み手は末尾の `result` を確認し、コマンドを直接実行した場合は終了ステータスも確認してください。

## トレースの絞り込みと保存

`trace-filter --cells N` は、`trace` が出力するバージョン1・2の JSONL を標準入力で受け付け、指定した個数まで主配列のセルを等間隔に追跡します。
2セル以上を追跡する場合は主配列の両端を含め、1セルの場合は添字0を選びます。
出力の `filtered-header.cells` には、追跡するセルの通し添字と初期値が入ります。
比較・交換・書き込みは追跡セルに関わるものを残し、処理範囲とピボットはすべて残します。
`swap.updates` には、交換後の追跡セルの添字と値が入ります。
末尾の `result` には全体の比較・交換・書き込み回数と、出力したイベントの件数 `visible_events` が入ります。
不正なレコードや途中で切れたトレースを読み込むと、標準エラーに理由を出して非ゼロで終了します。

圧縮保存する例には Bash と `zstd` が必要です。
全段が成功した場合に、一時ファイルを出力先へ移します。

```bash
set -o pipefail
output=./bubble.trace.filtered.jsonl.zst
temporary=$(mktemp "${output}.XXXXXX") || exit 1
trap 'rm -f -- "$temporary"' EXIT
if ./trace bubble --size 10000 --seed 42 --set rand |
   ./trace-filter --cells 64 |
   zstd -9 -c > "$temporary"; then
    mv -- "$temporary" "$output"
else
    exit 1
fi
```

## 比較ビューアー

ビューアー用データは `dist/samples/` に生成し、Git では追跡しません。
生成には Python 3 が必要で、1万要素用には `zstd` も必要です。

| ターゲット | 生成するサンプル |
| --- | --- |
| `make samples-64` | 64要素のベンチマークと全トレース |
| `make samples-10000` | 1万要素のベンチマーク、64セル追跡トレース、全トレース、区間計測プロファイル |
| `make samples` | 両サイズのサンプル |

1万要素の全トレースとプロファイルは、ビューアーの全セルモードで選べる7方式について生成します。
圧縮トレースには `zstd -9` を使います。
各サイズのファイルは一時ディレクトリで生成し、そのサイズの全コマンドが成功してから出力先に移します。

リポジトリのルートで静的成果物を生成してサーバーを起動し、ブラウザで `http://localhost:8000/` を開きます。

```sh
make build
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

`make build` はサンプルを生成し、HTML・CSS・JavaScript を `dist/index.html` と `dist/viewer/` にコピーします。
`homepage/apps/sort-algo/` にこのプロジェクトを置く場合、ルートの Makefile は `app.json` を検出し、アプリの `build` を呼んで成果物を公開先の `dist/apps/sort-algo/` に集約できます。

ビューアーは `dist/samples/rand-64-seed-42/` の計測結果とトレースを読み込み、64要素・シード42・`rand` の同じ入力に対する全9方式から左右の方式を選べます。
初期表示は `merge` と `hybrid` で、方式を選び直すと両方を先頭に戻します。
「1ステップ」は各方式のイベントを1件ずつ進め、「先頭に戻る」は両方式を初期状態に戻します。
自動再生では、計測時間が長い方式を約12秒に引き伸ばし、もう一方も同じ倍率で再生します。
一時停止中や展開が追いつかない間は共通の再生時計を止めます。
圧縮トレースは初回にイベント総数だけを数え、再生時はストリームを先頭から開き直します。
棒のツールチップで通し添字と値を確認できます。

サンプルの計測にはビルド済みの `benchmark` を使い、既定のコンパイル設定は `-O0` です。
方式の基準順はアルゴリズム一覧の順です。
基準順を先頭から1つずつ巡回した9通りで測り、続けて各順序を逆にした9通りで測ります。
各方式の計測用 JSONL には、1回の起動に相当する `header` と `result` の組を測定順に18組保存します。
各 `result.elapsed_ns` は `--repeat 101` での中央値で、ビューアーはその18値の中央値を表示します。

入力欄で「10,000要素（64セル追跡）」を選ぶと、`dist/samples/rand-10000-seed-42/` の絞り込み済みトレースと計測結果を読み込みます。
このモードでは CDN の `fzstd@0.1.1` を使って `.zst` をブラウザ内で逐次展開するため、CDN に接続できる必要があります。
追跡セルの元の添字は棒のツールチップで確認できます。
再生中の操作回数は表示した分を数え、完了後は `result` から全体の比較・交換・書き込み回数を表示します。
1万要素の計測は1組につき `--repeat 5` で、ビューアーは18組の中央値を表示します。

「10,000要素（全セル）」では、`heap`・`quick`・`merge`・`merge-bottom-up`・`hybrid`・`hybrid-bottom-up`・`intro` の全イベントを再生できます。
1ピクセルに複数のセルが収まるときは値の最小から最大までを描き、「表示幅」と「表示位置」で個別のセルを確認できます。
マージ系では64要素モードと同じ描画枠に、主配列を左、補助領域を右に表示します。
主配列と補助領域には同じ表示幅と表示位置を適用し、補助領域の添字は主配列に続く通し添字で表示します。
全セル表示も CDN の `fzstd@0.1.1` を使い、`dist/samples/rand-10000-seed-42/` にあるローカルの `*.trace.full.jsonl.zst` を逐次展開します。

全セルモードでは、同じ方式の `<方式>.profile.jsonl` があれば、そのチェックポイント間を線形補間してイベントの進み方を決めます。
左右の完了時間の比率には、引き続き `benchmark` の計測値を使います。
プロファイルがない場合や累積時間が0の場合、イベントは再生時間内に均等に配置します。
