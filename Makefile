APP_NAME := local-tube
BIN_DIR := bin

.PHONY: all web build test clean build-all

all: build

web:
	cd web && npm install && npm run build

build: web
	@mkdir -p $(BIN_DIR)
	CGO_ENABLED=0 go build -ldflags="-s -w" -o $(BIN_DIR)/$(APP_NAME) ./cmd/local-tube

test:
	go test -v ./...

build-all: web
	@mkdir -p $(BIN_DIR)
	CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -ldflags="-s -w" -o $(BIN_DIR)/$(APP_NAME)-linux-amd64 ./cmd/local-tube
	CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -ldflags="-s -w" -o $(BIN_DIR)/$(APP_NAME)-linux-arm64 ./cmd/local-tube
	CGO_ENABLED=0 GOOS=darwin GOARCH=amd64 go build -ldflags="-s -w" -o $(BIN_DIR)/$(APP_NAME)-darwin-amd64 ./cmd/local-tube
	CGO_ENABLED=0 GOOS=darwin GOARCH=arm64 go build -ldflags="-s -w" -o $(BIN_DIR)/$(APP_NAME)-darwin-arm64 ./cmd/local-tube
	CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -ldflags="-s -w" -o $(BIN_DIR)/$(APP_NAME)-windows-amd64.exe ./cmd/local-tube

clean:
	rm -rf $(BIN_DIR) internal/static/dist/*
	touch internal/static/dist/.gitkeep
